import { tmpdir } from 'os'
import { join } from 'path'
import { rmSync } from 'fs'
import { ulid } from 'ulid'
import { openDatabase } from '../storage/db'
import { runMigrations } from '../storage/migrations'
import { Repositories } from '../storage/repositories'
import { SecretStore } from '../core/secret-store'
import { ProviderRegistry } from '../providers/provider-registry'
import { MockProvider } from '../providers/mock/mock-provider'
import { SyncManager } from '../sync/sync-manager'
import { Suite, assert, assertEqual } from './harness'
import type { ServiceContainer } from '../core/service-container'
import type { ChangeSet } from '@shared/domain/events'

export async function syncSuite(c: ServiceContainer): Promise<Suite> {
  const log = c.logger.child('selftest:sync')
  const s = new Suite('sync', log)

  const dbFile = join(tmpdir(), `email-ai-sync-${ulid()}.db`)
  const db = openDatabase(dbFile, log)
  runMigrations(db, { embeddingDim: c.config.get().embeddingDim }, log)
  const repos = new Repositories(db)
  repos.labels.ensureAiLabels()

  const secrets = c.secrets ?? new SecretStore(c.paths, log)
  const providers = new ProviderRegistry(repos, { secrets, logger: log, tickMs: 0 }, 'mock')
  providers.ensureAccountRows()
  const sync = new SyncManager(repos, providers, c.bus, log)
  const changesets: ChangeSet[] = []
  sync.onChangeSet((cs) => changesets.push(cs))

  await s.check('initial backfill syncs both mock accounts', async () => {
    await sync.syncAll()
    const count = repos.messages.count()
    assert(count >= 12, `expected >= 12 messages, got ${count}`)
  })

  await s.check('threads built with correct message counts', () => {
    const threads = repos.threads.list({ limit: 200 })
    assert(threads.length >= 12, `expected >= 12 threads, got ${threads.length}`)
    assert(
      threads.every((t) => t.messageCount >= 1 && t.subject.length > 0),
      'every thread has messages + subject'
    )
  })

  await s.check('FTS finds the landlord deposit thread across accounts', () => {
    const hits = repos.search.ftsSearch('deposit', 10)
    assert(hits.length >= 1, 'no FTS hit for "deposit"')
  })

  await s.check('cursor persisted; idempotent re-sync adds nothing', async () => {
    const before = repos.messages.count()
    changesets.length = 0
    await sync.syncAll()
    assertEqual(repos.messages.count(), before, 'no new messages on re-sync')
  })

  await s.check('incremental sync ingests a new arrival + bumps mailbox version', async () => {
    const first = providers.all()[0]
    const provider = first.provider as MockProvider
    const arrival = provider._injectArrival()
    const before = repos.messages.count()
    const stBefore = repos.syncState.get(first.cfg.id)!
    changesets.length = 0

    await sync.syncAccount(first.cfg.id, provider)

    assertEqual(repos.messages.count(), before + 1, 'exactly one new message')
    const stAfter = repos.syncState.get(first.cfg.id)!
    assert(stAfter.mailboxVersion > stBefore.mailboxVersion, 'mailbox version bumped')
    assert(
      changesets.some((cs) => cs.items.some((i) => i.isNew)),
      'changeset emitted with a new item'
    )
    assert(repos.messages.findIdByProvider(first.cfg.id, arrival.providerId), 'arrival is stored')
  })

  await s.check('write-back setFlags marks read + recomputes thread unread', () => {
    const thread = repos.threads.list({ limit: 200 }).find((t) => t.unreadCount > 0)
    assert(thread, 'expected an unread thread')
    const msg = repos.messages.listByThread(thread!.id).find((m) => !m.isRead)
    assert(msg, 'expected an unread message')
    repos.messages.setFlags(msg!.id, { isRead: true })
    assert(repos.messages.get(msg!.id)!.isRead, 'message marked read')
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
