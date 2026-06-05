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
import { EMBED_SCHEME_VERSION } from '../search/embed-scheme'
import { Labeler } from '../labeling/labeler'
import { Suite, assert, assertEqual } from './harness'
import { parseSearchQuery } from '../search/query-parser'
import type { CoreContainer } from '../core/service-container'
import { AI_LABELS, type Message } from '@shared/domain/model'

export async function searchSuite(c: CoreContainer): Promise<Suite> {
  const log = c.logger.child('selftest:search')
  const s = new Suite('search+label', log)

  const dbFile = join(tmpdir(), `email-ai-search-${ulid()}.db`)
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
  const labeler = new Labeler(repos, ai, c.bus, log, { useLLM: false }) // deterministic heuristics

  sync.onChangeSet((cs) => indexer.onChangeSet(cs))

  const allMessages = (): Message[] =>
    repos.threads.list({ limit: 500 }).flatMap((t) => repos.messages.listByThread(t.id))
  const find = (needle: string): Message | undefined =>
    allMessages().find((m) => m.subject.toLowerCase().includes(needle.toLowerCase()))
  const aiLabelOf = (m: Message): string | undefined =>
    repos.messages.get(m.id)?.labels.find((l) => l.source === 'ai')?.name

  await sync.syncAll()
  await indexer.backfillPending()
  await labeler.backfillUnlabeled()

  await s.check('every message gets an embedding (backfill drains)', () => {
    assert(repos.messages.listUnembedded(100).length === 0, 'unembedded messages remain')
  })

  await s.check('hybrid search surfaces the deposit thread', async () => {
    const results = await search.hybrid('landlord deposit first month', { limit: 5 })
    assert(results.length > 0, 'no results')
    assert(
      results.slice(0, 3).some((r) => /deposit|lease/i.test(r.message.subject)),
      `deposit thread not in top 3: ${results.map((r) => r.message.subject).join(' | ')}`
    )
  })

  await s.check('hybrid search surfaces the lunch thread', async () => {
    const results = await search.hybrid('ramen lunch friday', { limit: 5 })
    assert(
      results.slice(0, 3).some((r) => /lunch/i.test(r.message.subject)),
      `lunch thread not in top 3: ${results.map((r) => r.message.subject).join(' | ')}`
    )
  })

  await s.check('every message receives an AI label', () => {
    const unl = repos.messages.listUnlabeled(100)
    assert(unl.length === 0, `${unl.length} messages still unlabeled`)
  })

  await s.check('heuristic labels are sensible', () => {
    const cases: Array<[string, string]> = [
      ['deposit question', 'Action needed'],
      ['Standup moved', 'Meeting'],
      ['Weekly digest', 'Newsletter'],
      ['Lunch Friday', 'Social'],
      ['invoice #1042 overdue', 'Action needed']
    ]
    for (const [needle, expected] of cases) {
      const m = find(needle)
      assert(m, `seed message "${needle}" not found`)
      const label = aiLabelOf(m!)
      assert(label === expected, `"${needle}" labeled "${label}", expected "${expected}"`)
    }
  })

  await s.check('re-label leaves exactly one AI category (mutual exclusivity)', () => {
    const m = find('deposit question')
    assert(m, 'seed message "deposit question" not found')
    const aiCategoryCount = (): number => {
      const labels = repos.messages.get(m!.id)?.labels ?? []
      return labels.filter(
        (l) => l.source === 'ai' && (AI_LABELS as readonly string[]).includes(l.name)
      ).length
    }
    assert(aiCategoryCount() === 1, `expected one AI category before relabel, got ${aiCategoryCount()}`)
    // Swap to a different AI category, then to a third — must never accumulate. The taxonomy is now
    // dynamic (kind='category' rows seeded by ensureAiLabels), so resolve the real category label ids
    // rather than fabricating ad-hoc rows: assignAiCategory clears prior categories by matching those
    // same kind='category' rows, which is exactly the mutual-exclusivity invariant under test.
    const defByName = new Map(repos.labels.listAiLabels().map((d) => [d.name, d.id]))
    const fyiId = defByName.get('FYI')
    assert(fyiId, 'seeded FYI category not found')
    repos.tx(() => repos.labels.assignAiCategory(m!.id, fyiId!, 0.9))
    assert(aiLabelOf(m!) === 'FYI', `expected FYI after relabel, got ${aiLabelOf(m!)}`)
    assert(aiCategoryCount() === 1, `relabel accumulated ${aiCategoryCount()} AI categories`)
    const meetingId = defByName.get('Meeting')
    assert(meetingId, 'seeded Meeting category not found')
    repos.tx(() => repos.labels.assignAiCategory(m!.id, meetingId!, 0.9))
    assert(aiLabelOf(m!) === 'Meeting', `expected Meeting after relabel, got ${aiLabelOf(m!)}`)
    assert(aiCategoryCount() === 1, `second relabel accumulated ${aiCategoryCount()} AI categories`)
  })

  await s.check('operator parsing extracts structured filters + free-text remainder', () => {
    const p = parseSearchQuery(
      'from:alice subject:"quarterly report" has:attachment is:unread before:2024-03-01 budget plan'
    )
    assertEqual(p.filters.from, 'alice', 'from: parsed')
    assertEqual(p.filters.subject, 'quarterly report', 'quoted subject: parsed verbatim')
    assertEqual(p.filters.hasAttachment, true, 'has:attachment parsed')
    assertEqual(p.filters.isUnread, true, 'is:unread parsed')
    assert(p.filters.before !== undefined, 'before: parsed to an epoch')
    assertEqual(new Date(p.filters.before!).getMonth(), 2, 'before: month is March (0-indexed)')
    assertEqual(p.text, 'budget plan', 'free text is the un-consumed remainder')
    // Unknown/garbage operators and invalid values fall through to free text, never to a filter.
    const g = parseSearchQuery('foo:bar before:nope hello')
    assert(g.filters.before === undefined, 'unparseable before: must not set a filter')
    assertEqual(g.text, 'foo:bar before:nope hello', 'unknown operators preserved as free text')
  })

  await s.check('operator filter narrows the candidate set (from: applied as SQL)', async () => {
    // A pure-operator query resolves via filterCandidates (SQL WHERE), not FTS/vec. Pick a real sender
    // and assert every hit actually matches that sender (the filter is applied, not ignored).
    const sample = allMessages().find((m) => (m.from.email || m.from.name || '').length > 0)
    assert(sample, 'expected a seeded message with a sender')
    const needle = (sample!.from.email || sample!.from.name || '').split('@')[0].slice(0, 4).toLowerCase()
    assert(needle.length >= 2, 'sender needle long enough to filter on')
    const res = await search.search(`from:${needle}`)
    assert(res.pureFilter, 'pure-operator query takes the filter path')
    assert(res.items.length > 0, `no hits for from:${needle}`)
    assert(
      res.items.every((it) => `${it.message.from.name} ${it.message.from.email}`.toLowerCase().includes(needle)),
      'every from: hit actually matches the sender filter'
    )
  })

  await s.check('free-text total is an exhaustive match count, not a page-window count', async () => {
    // Find a free-text token that matches more messages than fit on one small page, so the bug (total =
    // count of the limit+offset ranking window) would visibly under-report. Probe a few common tokens.
    const probe = async (term: string): Promise<number> =>
      repos.search.ftsMatchCount(term)
    let term = ''
    let matches = 0
    for (const cand of ['the', 'meeting', 'you', 'your', 'for', 'this', 'and']) {
      const n = await probe(cand)
      if (n > matches) {
        matches = n
        term = cand
      }
    }
    assert(matches >= 2, `no free-text token matched >=2 seed messages (best "${term}": ${matches})`)
    const pageSize = 1
    const res = await search.search(term, { limit: pageSize, offset: 0 })
    assert(!res.pureFilter, 'free-text query must take the ranking path')
    // total must reflect ALL matches, not just the one-row page the renderer received.
    assert(
      res.total >= matches,
      `total ${res.total} under-reports the ${matches} FTS matches (page-window leak)`
    )
    assert(
      res.total > res.items.length,
      `total ${res.total} should exceed the ${res.items.length}-item page for hasMore to fire`
    )
  })

  await s.check('FTS external-content triggers keep the index in sync on update + delete', () => {
    // Take a real synced message, stamp a unique nonce into its body via the repo upsert (UPDATE path),
    // and confirm the AFTER UPDATE trigger reindexed it: the new term is findable, and after a delete
    // the AFTER DELETE trigger removes it (no stale rows — the known external-content drift risk).
    const victim = allMessages()[0]
    assert(victim, 'expected at least one synced message')
    const providerThreadId = repos.threads.providerThreadId(victim.threadId)
    assert(providerThreadId, 'expected a provider thread id for the victim')
    const nonce = `zqxnonce${Date.now().toString(36)}`
    const oldToken = (victim.subject.match(/[a-z]{4,}/i)?.[0] ?? '').toLowerCase()

    repos.messages.upsert({
      accountId: victim.accountId,
      providerId: victim.providerId,
      providerThreadId: providerThreadId!,
      internetMessageId: victim.internetMessageId ?? null,
      from: victim.from,
      to: victim.to,
      cc: victim.cc,
      subject: `${nonce} subject`,
      snippet: victim.snippet,
      bodyText: `${nonce} body text`,
      bodyHtml: victim.bodyHtml ?? null,
      date: victim.date,
      isRead: victim.isRead,
      isStarred: victim.isStarred,
      folder: victim.folder,
      attachments: victim.attachments
    })

    const afterUpdate = repos.search.ftsSearch(nonce, 10)
    assert(
      afterUpdate.some((r) => r.messageId === victim.id),
      'AFTER UPDATE trigger did not reindex the new body into messages_fts'
    )
    if (oldToken && oldToken.length > 1 && !nonce.includes(oldToken)) {
      const stale = repos.search.ftsSearch(oldToken, 50)
      assert(
        !stale.some((r) => r.messageId === victim.id),
        'old subject term still indexed after update (stale FTS row — trigger drift)'
      )
    }

    repos.messages.delete(victim.id)
    const afterDelete = repos.search.ftsSearch(nonce, 10)
    assert(
      !afterDelete.some((r) => r.messageId === victim.id),
      'AFTER DELETE trigger did not remove the row from messages_fts (stale index)'
    )
  })

  await s.check('embedding backend tag persists + gates re-embed (no silent corruption)', async () => {
    const dim = c.config.get().embeddingDim
    // reconcileBackend() is the real startup path that records index-level provenance (embed_state).
    // On a fresh index (no embed_state yet) it rebuilds + resets has_embedding; re-drain to reach the
    // steady state the real startup reaches (reconcile -> backfill).
    await indexer.reconcileBackend()
    await indexer.backfillPending()
    const state = repos.search.getEmbedState()
    assert(state !== null, 'embed_state not persisted by reconcileBackend')
    assert(
      state!.backend === 'hash' && state!.embedDim === dim,
      `embed_state mismatch: ${state!.backend}/${state!.embedDim}`
    )
    assert(state!.scheme === EMBED_SCHEME_VERSION, `embed_state scheme mismatch: ${state!.scheme}`)
    // Same backend/dim/scheme must be a no-op: no rebuild, embeddings untouched (no re-embed churn).
    const noop = repos.tx(() =>
      repos.search.reconcileEmbedBackend('hash', dim, EMBED_SCHEME_VERSION)
    )
    assert(noop === false, 'same-backend reconcile should be a no-op')
    assert(repos.messages.listUnembedded(100).length === 0, 'no-op reconcile must not drop embeddings')
    // A scheme bump MUST gate a rebuild too (prefix/cleaning change → vec geometry change), exactly
    // like a dim change, so prefixed and unprefixed vectors never coexist.
    const schemeRebuilt = repos.tx(() =>
      repos.search.reconcileEmbedBackend('hash', dim, EMBED_SCHEME_VERSION + 1)
    )
    assert(schemeRebuilt === true, 'scheme bump should trigger a rebuild')
    // A dim change MUST gate a rebuild: drop vec table + reset has_embedding so a re-embed is forced
    // (never silently mixing incompatible vectors).
    const rebuilt = repos.tx(() =>
      repos.search.reconcileEmbedBackend('hash', dim + 1, EMBED_SCHEME_VERSION + 1)
    )
    assert(rebuilt === true, 'dim change should trigger a rebuild')
    assert(
      repos.messages.listUnembedded(100).length > 0,
      'dim change must reset has_embedding to force re-embed'
    )
    assert(repos.search.getEmbedState()?.embedDim === dim + 1, 'new dim not persisted after rebuild')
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
