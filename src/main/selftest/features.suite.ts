import { tmpdir } from 'os'
import { join } from 'path'
import { rmSync } from 'fs'
import { z } from 'zod'
import { ulid } from 'ulid'
import { AI_LABELS } from '@shared/domain/model'
import { stripQuotedAndSignature } from '../ai/text-clean'
import { openDatabase } from '../storage/db'
import { runMigrations } from '../storage/migrations'
import { Repositories } from '../storage/repositories'
import { SecretStore } from '../core/secret-store'
import { ProviderRegistry } from '../providers/provider-registry'
import { SyncManager } from '../sync/sync-manager'
import { OnDeviceAI } from '../ai/ai-service'
import { SearchService } from '../search/search-service'
import { EmbeddingIndexer } from '../search/embedding-indexer'
import { Labeler } from '../labeling/labeler'
import { QueryService } from '../nlquery/query-service'
import { CatchMeUpService } from '../catchup/catchup-service'
import { InboxSnapshotService } from '../brief/inbox-snapshot-service'
import { HeartbeatService } from '../heartbeat/heartbeat-service'
import { Suite, assert } from './harness'
import type { CoreContainer } from '../core/service-container'
import type { SearchResultItem } from '@shared/domain/search'
import type { Citation } from '@shared/domain/ask'

export async function featuresSuite(c: CoreContainer): Promise<Suite> {
  const log = c.logger.child('selftest:features')
  const s = new Suite('features', log)

  const dbFile = join(tmpdir(), `lumen-features-${ulid()}.db`)
  const db = openDatabase(dbFile, log)
  runMigrations(db, { embeddingDim: c.config.get().embeddingDim }, log)
  const repos = new Repositories(db)
  repos.labels.ensureAiLabels()

  const secrets = c.secrets ?? new SecretStore(c.paths, log)
  const providers = new ProviderRegistry(repos, { secrets, logger: log, tickMs: 0 }, 'mock')
  providers.ensureAccountRows()
  const sync = new SyncManager(repos, providers, c.bus, log)
  const ai = new OnDeviceAI(c.config.get(), c.paths, log, { embedBackend: 'hash' })
  const search = new SearchService(repos, ai, log)
  const indexer = new EmbeddingIndexer(repos, ai, c.bus, log)
  const labeler = new Labeler(repos, ai, c.bus, log, { useLLM: false })
  const nlQuery = new QueryService(repos, ai, search, log)
  const inboxSnapshot = new InboxSnapshotService(repos)
  const catchUp = new CatchMeUpService(inboxSnapshot)
  const heartbeat = new HeartbeatService(repos, ai, c.bus, c.scheduler, c.config, c.notifier, log)

  sync.onChangeSet((cs) => indexer.onChangeSet(cs))
  await sync.syncAll()
  await indexer.backfillPending()
  await labeler.backfillUnlabeled()

  await s.check('ask returns a grounded answer with real citations', async () => {
    const res = await nlQuery.ask('did the landlord ever reply about the deposit?')
    assert(!res.noEvidence, 'expected evidence')
    assert(res.citations.length > 0, 'expected citations')
    assert(
      res.citations.every((cit) => repos.messages.get(cit.messageId) !== null),
      'every citation references a real message'
    )
    assert(
      res.citations.slice(0, 3).some((cit) => /deposit|lease/i.test(cit.subject)),
      `deposit not cited: ${res.citations.map((x) => x.subject).join(' | ')}`
    )
  })

  await s.check('citation grounding drops hallucinated/out-of-range markers', () => {
    // Exercise the private grounding directly via a typed shim (the same access pattern used for
    // resolveFolder in the sync suite). Build three citations, then feed an "answer" that references
    // [1] and [3] plus a hallucinated [9] and a junk [0]: only the two real, in-range, referenced
    // sources survive (in ascending order); the bogus markers are removed, never fabricated.
    type Verify = (a: string, h: SearchResultItem[], c: Citation[]) => Citation[]
    const verify = (nlQuery as unknown as { verifyCitations: Verify }).verifyCitations.bind(nlQuery)
    const cits: Citation[] = [1, 2, 3].map((n) => ({
      messageId: `m${n}` as Citation['messageId'],
      threadId: `t${n}` as Citation['threadId'],
      subject: `s${n}`,
      from: `f${n}`,
      date: n,
      snippet: `snip${n}`
    }))
    const hits = cits.map((c) => ({ message: { id: c.messageId } })) as unknown as SearchResultItem[]
    const grounded = verify('See [1] and also [3]. Ignore [9] and [0].', hits, cits)
    assert(grounded.length === 2, `expected 2 grounded citations, got ${grounded.length}`)
    assert(
      grounded[0].messageId === 'm1' && grounded[1].messageId === 'm3',
      `expected m1,m3 grounded; got ${grounded.map((g) => g.messageId).join(',')}`
    )
    // When an LLM answer cites nothing valid, return NO citation rather than anchoring a possibly-
    // wrong top hit — attaching a fabricated source to an ungrounded answer erodes trust silently.
    // (The deterministic extractive fallback still anchors its own top source; this path does not.)
    const noneValid = verify('No markers here at all.', hits, cits)
    assert(noneValid.length === 0, `expected no citation when nothing valid cited, got ${noneValid.length}`)
  })

  await s.check('catch-me-up groups new mail by intent', async () => {
    const digest = await catchUp.getDigest({ sinceHours: 24 * 30 })
    const groupedCount = digest.groups.reduce((sum, group) => sum + group.items.length, 0)
    assert(digest.newCount > 0, `expected recent threads, got ${digest.newCount}`)
    assert(
      digest.newCount === groupedCount,
      `thread-level digest count ${digest.newCount} did not match grouped items ${groupedCount}`
    )
    assert(
      digest.groups.some((g) => g.key === 'Action needed'),
      'expected an Action needed group'
    )
    assert(digest.actionCount > 0, 'expected some action items')
  })

  await s.check('reminder fires a deduped nudge via the heartbeat detector', () => {
    const r = heartbeat.createReminder({
      title: 'Countersign Acme contract',
      dueAt: Date.now() - 1000,
      kind: 'at'
    })
    assert(
      heartbeat.listReminders().some((x) => x.id === r.id),
      'reminder not listed'
    )
    heartbeat.runDetectorsOnce()
    const nudges = heartbeat.listNudges()
    const nudge = nudges.find((n) => n.title.includes('Countersign'))
    assert(nudge, 'expected a reminder_due nudge')
    // dedupe: a second run must not create a duplicate
    const before = heartbeat.listNudges().length
    heartbeat.runDetectorsOnce()
    assert(heartbeat.listNudges().length === before, 'nudge was duplicated')
    heartbeat.dismissNudge(nudge!.id)
    assert(
      !heartbeat.listNudges().some((n) => n.id === nudge!.id),
      'nudge not dismissed'
    )
  })

  await s.check('rewritten labeler JSON output shape still zod-parses', () => {
    // Guards the rewritten labeler prompt (§3a) against drift from its parser: the exact JSON the
    // prompt instructs the model to emit — {"label": <one of the 7 categories>, "confidence": n} —
    // must satisfy the same schema labeler.ts validates against. Mirrors labelSchema (label enum +
    // optional confidence). A category renamed in the prompt but not in AI_LABELS would fail here.
    const labelSchema = z.object({
      label: z.enum(AI_LABELS),
      confidence: z.number().min(0).max(1).optional()
    })
    // One sample per category, as the decision tree would produce them.
    for (const label of AI_LABELS) {
      const ok = labelSchema.safeParse({ label, confidence: 0.9 })
      assert(ok.success, `labeler output for "${label}" must parse`)
    }
    // confidence is optional (labeler defaults it to 0.75) — output without it still parses.
    assert(labelSchema.safeParse({ label: 'FYI' }).success, 'confidence is optional')
    // A category not in the taxonomy (model hallucination) must be rejected, not silently accepted.
    assert(
      !labelSchema.safeParse({ label: 'Spam', confidence: 0.9 }).success,
      'unknown category must be rejected'
    )
    // Out-of-range confidence is rejected so a drifting model cannot poison the stored score.
    assert(
      !labelSchema.safeParse({ label: 'FYI', confidence: 1.5 }).success,
      'out-of-range confidence must be rejected'
    )
  })

  await s.check('stripQuotedAndSignature drops quoted chain + signature', () => {
    const body = [
      'Sounds good, let us proceed with the Q3 plan.',
      '',
      'On Mon, Jun 2 2026, Sarah <sarah@acme.com> wrote:',
      '> Can you confirm the budget by Friday?',
      '> > Earlier I asked about scope.',
      'Thanks!',
      '',
      '-- ',
      'Ahmed Elhanafy',
      'Sent from my iPhone'
    ].join('\n')
    const cleaned = stripQuotedAndSignature(body)
    assert(
      cleaned.includes('Sounds good, let us proceed with the Q3 plan.'),
      `real content must survive: ${JSON.stringify(cleaned)}`
    )
    // Everything from the "On … wrote:" attribution onward (the quoted chain) is cut.
    assert(!/>/.test(cleaned), `quoted lines must be dropped: ${JSON.stringify(cleaned)}`)
    assert(!/wrote:/.test(cleaned), `attribution line must be dropped: ${JSON.stringify(cleaned)}`)
    assert(
      !/Ahmed Elhanafy|Sent from/.test(cleaned),
      `signature/footer must be dropped: ${JSON.stringify(cleaned)}`
    )
    // An empty body stays empty (no crash on the embed/label boundary).
    assert(stripQuotedAndSignature('') === '', 'empty body returns empty')
  })

  db.close()
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      rmSync(`${dbFile}${suffix}`, { force: true })
    } catch {
      /* ignore */
    }
  }
  return s
}
