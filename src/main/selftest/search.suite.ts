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
import { Suite, assert } from './harness'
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
    // Swap to a different AI category, then to a third — must never accumulate.
    const fyiId = repos.labels.ensureLabel({ accountId: null, name: 'FYI', kind: 'system' })
    repos.tx(() => repos.labels.assignAiCategory(m!.id, fyiId, 0.9))
    assert(aiLabelOf(m!) === 'FYI', `expected FYI after relabel, got ${aiLabelOf(m!)}`)
    assert(aiCategoryCount() === 1, `relabel accumulated ${aiCategoryCount()} AI categories`)
    const meetingId = repos.labels.ensureLabel({ accountId: null, name: 'Meeting', kind: 'system' })
    repos.tx(() => repos.labels.assignAiCategory(m!.id, meetingId, 0.9))
    assert(aiLabelOf(m!) === 'Meeting', `expected Meeting after relabel, got ${aiLabelOf(m!)}`)
    assert(aiCategoryCount() === 1, `second relabel accumulated ${aiCategoryCount()} AI categories`)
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
    // Same backend/dim must be a no-op: no rebuild, embeddings untouched (no silent re-embed churn).
    const noop = repos.tx(() => repos.search.reconcileEmbedBackend('hash', dim))
    assert(noop === false, 'same-backend reconcile should be a no-op')
    assert(repos.messages.listUnembedded(100).length === 0, 'no-op reconcile must not drop embeddings')
    // A dim change MUST gate a rebuild: drop vec table + reset has_embedding so a re-embed is forced
    // (never silently mixing incompatible vectors).
    const rebuilt = repos.tx(() => repos.search.reconcileEmbedBackend('hash', dim + 1))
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
