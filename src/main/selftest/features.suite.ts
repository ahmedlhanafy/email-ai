import { tmpdir } from 'os'
import { join } from 'path'
import { rmSync } from 'fs'
import { ulid } from 'ulid'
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
import { HeartbeatService } from '../heartbeat/heartbeat-service'
import { Suite, assert } from './harness'
import type { CoreContainer } from '../core/service-container'
import type { SearchResultItem } from '@shared/domain/search'
import type { Citation } from '@shared/domain/ask'

export async function featuresSuite(c: CoreContainer): Promise<Suite> {
  const log = c.logger.child('selftest:features')
  const s = new Suite('features', log)

  const dbFile = join(tmpdir(), `email-ai-features-${ulid()}.db`)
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
  const catchUp = new CatchMeUpService(repos, ai, log)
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
    // When the answer cites nothing valid, anchor to the single top retrieved hit (deterministic).
    const anchored = verify('No markers here at all.', hits, cits)
    assert(anchored.length === 1 && anchored[0].messageId === 'm1', 'expected top-hit anchor fallback')
  })

  await s.check('catch-me-up groups new mail by intent', async () => {
    const digest = await catchUp.getDigest({ sinceHours: 24 * 30 })
    assert(digest.newCount >= 12, `expected >= 12 new, got ${digest.newCount}`)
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
