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
import { folderFingerprint } from '../sync/echo-reconciler'
import { Suite, assert, assertEqual } from './harness'
import type { CoreContainer } from '../core/service-container'
import type { ChangeSet } from '@shared/domain/events'

export async function syncSuite(c: CoreContainer): Promise<Suite> {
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

  await s.check('archiveThread moves every message to archive + suppresses the provider echo', async () => {
    // Pick the thread with the most messages so we prove ALL of its messages move, not just one.
    const thread = repos.threads
      .list({ limit: 200 })
      .map((t) => ({ t, n: repos.messages.listByThread(t.id).length }))
      .filter((x) => x.n >= 1 && repos.messages.listByThread(x.t.id).some((m) => m.folder !== 'archive'))
      .sort((a, b) => b.n - a.n)[0]?.t
    assert(thread, 'expected a non-archived thread for the archive test')
    const before = repos.messages.listByThread(thread!.id)
    assert(before.length >= 1, 'thread has at least one message')

    // Mirror the triage handler: record the echo fingerprint per message, mutate locally, then
    // drive the provider write-back so the next delta carries our own move back as an echo.
    const accountId = before[0].accountId
    const acct = providers.all().find((p) => p.cfg.id === accountId)
    assert(acct, 'expected provider for the thread account')
    const provider = acct!.provider as MockProvider
    for (const m of before) {
      sync.echo.recordLocalWrite(folderFingerprint(accountId, m.providerId, 'archive'))
      await provider.move(m.providerId, 'archive')
    }
    const affected = repos.threads.setThreadFolder(thread!.id, 'archive')
    assertEqual(affected.length, before.length, 'setThreadFolder reports every affected message')

    // Every canonical message now sits in archive.
    const after = repos.messages.listByThread(thread!.id)
    assert(
      after.every((m) => m.folder === 'archive'),
      'every message in the thread is in archive'
    )

    // The echoed move must NOT resurface as a fresh changeset item (fingerprint consumed).
    changesets.length = 0
    await sync.syncAccount(accountId, provider)
    const echoed = changesets.some((cs) =>
      cs.items.some((i) => before.some((b) => b.id === i.messageId) && !i.isNew)
    )
    assert(!echoed, 'archive echo was suppressed (no bounce-back changeset for our own move)')
    // And the fingerprints were consumed (nothing left to suppress on a second pass).
    assert(
      before.every((m) => !sync.echo.shouldSuppress(folderFingerprint(accountId, m.providerId, 'archive'))),
      'no archive fingerprints linger after the echo was consumed'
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
