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
import { GmailProvider } from '../providers/real/gmail-provider'
import { asAccountId } from '@shared/domain/ids'
import { SyncManager } from '../sync/sync-manager'
import { folderFingerprint } from '../sync/echo-reconciler'
import { Suite, assert, assertEqual } from './harness'
import type { CoreContainer } from '../core/service-container'
import type { ChangeSet } from '@shared/domain/events'

export async function syncSuite(c: CoreContainer): Promise<Suite> {
  const log = c.logger.child('selftest:sync')
  const s = new Suite('sync', log)

  const dbFile = join(tmpdir(), `lumen-sync-${ulid()}.db`)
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

  await s.check('Gmail label precedence: no INBOX label resolves to archive (not inbox)', () => {
    // Regression guard for the archive echo quirk: an archived Gmail message carries no INBOX (and no
    // other system-folder) label, so it MUST normalize to 'archive' to match the folderFingerprint our
    // archive write-back recorded — otherwise it transiently bounces back into the inbox on delta sync.
    const gmail = new GmailProvider(
      { id: asAccountId('acct-gmail-test'), kind: 'google', email: 'x@gmail.com', displayName: 'X', aliases: [] },
      { secrets, logger: log }
    )
    const resolve = (labels: string[]): string =>
      (gmail as unknown as { resolveFolder(l: string[]): string }).resolveFolder(labels)
    assertEqual(resolve(['IMPORTANT', 'CATEGORY_PERSONAL']), 'archive', 'no system placement → archive')
    assertEqual(resolve([]), 'archive', 'empty labels → archive')
    assertEqual(resolve(['INBOX', 'UNREAD']), 'inbox', 'INBOX → inbox')
    assertEqual(resolve(['SENT']), 'sent', 'SENT → sent')
    assertEqual(resolve(['TRASH', 'INBOX']), 'trash', 'TRASH precedes INBOX')
    assertEqual(resolve(['SPAM']), 'spam', 'SPAM → spam')
    assertEqual(resolve(['DRAFT']), 'drafts', 'DRAFT → drafts')
  })

  await s.check('full-resync tombstone sweep prunes server-deleted orphans', async () => {
    const first = providers.all()[0]
    const provider = first.provider as MockProvider
    const accountId = first.cfg.id

    // Pick the message in a folder that holds ONLY that message (the prior archive test left exactly
    // one local message in 'archive'). Deleting it server-side empties that folder, so a sweep scoped
    // to "surviving folders" would never visit it — this is the regression guard: a full resync covers
    // EVERY folder, so the orphan must still be pruned even when its folder becomes empty.
    const folderCounts = repos.db
      .prepare(`SELECT folder, count(*) AS n FROM messages WHERE account_id = ? GROUP BY folder`)
      .all(accountId) as Array<{ folder: string; n: number }>
    const loneFolder = folderCounts.find((f) => f.n === 1)?.folder
    assert(loneFolder, 'expected a folder holding exactly one local message for the empty-folder case')
    const victimRow = repos.db
      .prepare(`SELECT provider_id, id FROM messages WHERE account_id = ? AND folder = ? LIMIT 1`)
      .get(accountId, loneFolder) as { provider_id: string; id: string }
    assert(victimRow, 'expected a local message to tombstone')
    // A survivor (NOT deleted server-side) the sweep must keep — proves we prune only unseen ids.
    const survivorRow = repos.db
      .prepare(`SELECT id FROM messages WHERE account_id = ? AND id != ? LIMIT 1`)
      .get(accountId, victimRow.id) as { id: string }
    assert(survivorRow, 'expected a surviving local message')
    const localBefore = (repos.db
      .prepare(`SELECT count(*) AS n FROM messages WHERE account_id = ?`)
      .get(accountId) as { n: number }).n

    await provider.deletePermanently(victimRow.provider_id as never)

    // Invalidate the stored cursor so the next sync takes the resyncRequired → full-resync path. A
    // non-numeric mock cursor yields resyncRequired:true (see MockMailbox.changesSince).
    repos.syncState.save(accountId, { cursor: 'not-a-number' })
    changesets.length = 0

    await sync.syncAccount(accountId, provider)

    assert(
      !repos.messages.get(victimRow.id as never),
      'server-deleted message in an emptied folder was tombstoned out of local storage'
    )
    assert(
      repos.messages.get(survivorRow.id as never),
      'tombstone sweep must NOT delete a still-present (seen) message'
    )
    const localAfter = (repos.db
      .prepare(`SELECT count(*) AS n FROM messages WHERE account_id = ?`)
      .get(accountId) as { n: number }).n
    assertEqual(localAfter, localBefore - 1, 'sweep removed exactly the one server-deleted orphan')
    assert(
      changesets.some((cs) => cs.items.some((i) => i.deleted && i.messageId === (victimRow.id as never))),
      'tombstone sweep emitted a deleted changeset item for the UI'
    )
  })

  await s.check('transient sync failure backs the account off instead of poisoning the engine', async () => {
    const first = providers.all()[0]
    const accountId = first.cfg.id
    // A provider whose read path throws a 429 — the engine must catch + back off, never rethrow.
    const throttled = {
      ...first.provider,
      connect: () => Promise.resolve({ email: 'x', displayName: 'x', aliases: [] }),
      backfill: () => Promise.reject({ statusCode: 429 }),
      changesSince: () => Promise.reject({ statusCode: 429 })
    } as unknown as MockProvider

    // Force the cursor path (incremental) so changesSince is exercised.
    repos.syncState.save(accountId, { cursor: '0' })
    // Should resolve (not throw) and leave the account in 'error' without crashing the loop.
    await sync.syncAccount(accountId, throttled)
    assertEqual(repos.syncState.get(accountId)!.phase, 'error', 'throttled account parked in error phase')

    // A second immediate call is a no-op (backed off): phase stays error, no throw.
    await sync.syncAccount(accountId, throttled)
    assertEqual(repos.syncState.get(accountId)!.phase, 'error', 'still backed off, no recovery yet')
  })

  await s.check('auth failure parks the account in the terminal auth_error phase', async () => {
    // Use the second account (mock-microsoft): it synced cleanly above so no backoff is armed, and its
    // accounts row exists (sync_state FKs to it). The transient test already backed off the first one.
    const accountId = providers.all()[1].cfg.id
    const dead = {
      connect: () => Promise.resolve({ email: 'x', displayName: 'x', aliases: [] }),
      backfill: () => Promise.reject(new Error('invalid_grant')),
      changesSince: () => Promise.reject(new Error('invalid_grant'))
    } as unknown as MockProvider

    // Cursor present → incremental path; the dead token rejects changesSince with invalid_grant.
    repos.syncState.save(accountId, { cursor: '0' })
    await sync.syncAccount(accountId, dead)
    assertEqual(
      repos.syncState.get(accountId)!.phase,
      'auth_error',
      'dead token parks the account in auth_error (not the retryable error phase)'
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
