import { tmpdir } from 'os'
import { join } from 'path'
import { rmSync } from 'fs'
import { ulid } from 'ulid'
import { openDatabase } from '../storage/db'
import { runMigrations } from '../storage/migrations'
import { Repositories } from '../storage/repositories'
import { Suite, assert, assertEqual } from './harness'
import type { Logger } from '../core/logger'
import { newAccountId, asProviderMessageId, asProviderThreadId } from '@shared/domain/ids'
import { familyOf, DEFAULT_AI_LABELS, type Account } from '@shared/domain/model'

export async function storageSuite(log: Logger): Promise<Suite> {
  const s = new Suite('storage', log)
  const dbFile = join(tmpdir(), `lumen-selftest-${ulid()}.db`)
  const db = openDatabase(dbFile, log)
  const dim = 8

  await s.check('migrations create schema', () => {
    runMigrations(db, { embeddingDim: dim }, log)
    const v = db.pragma('user_version', { simple: true })
    assert((v as number) >= 1, 'user_version not advanced')
  })

  const repos = new Repositories(db)
  const accountId = newAccountId()
  const account: Account = {
    id: accountId,
    kind: 'mock-google',
    family: familyOf('mock-google'),
    email: 'ahmed@gmail.com',
    displayName: 'Ahmed',
    aliases: ['ahmed@gmail.com'],
    signature: null,
    createdAt: Date.now(),
    demoPersona: null
  }

  await s.check('account upsert + read', () => {
    repos.accounts.upsert(account)
    const got = repos.accounts.get(accountId)
    assert(got, 'account not found')
    assertEqual(got!.email, 'ahmed@gmail.com', 'email roundtrip')
  })

  await s.check('AI labels seeded', () => {
    repos.labels.ensureAiLabels()
    // Built-in AI labels are now the dynamic, account-global category taxonomy (kind='category'),
    // not kind='system'. listAiLabels() returns exactly that set in display order — the full
    // DEFAULT_AI_LABELS seed (the heuristic built-ins plus the fixed "Other" catch-all).
    const cats = repos.labels.listAiLabels()
    assertEqual(cats.length, DEFAULT_AI_LABELS.length, 'AI category count')
  })

  const providerId = asProviderMessageId('g-msg-1')
  const providerThreadId = asProviderThreadId('g-thr-1')
  let canonicalId = ''

  await s.check('idempotent message upsert by (account, providerId)', () => {
    const input = {
      accountId,
      providerId,
      providerThreadId,
      internetMessageId: '<abc@mail>',
      from: { name: 'Marcus Webb', email: 'marcus@landlord.com' },
      to: [{ email: 'ahmed@gmail.com' }],
      cc: [],
      subject: 'Lease renewal — deposit question',
      snippet: 'the $2,400 deposit will be applied…',
      bodyText: 'Hi Ahmed, the $2,400 deposit will be applied to your first month. Please confirm.',
      bodyHtml: null,
      date: Date.now(),
      isRead: false,
      isStarred: false,
      folder: 'inbox',
      attachments: []
    }
    const first = repos.messages.upsert(input)
    assert(first.isNew, 'first upsert should be new')
    canonicalId = first.id
    const second = repos.messages.upsert({ ...input, subject: 'Lease renewal — deposit question (edited)' })
    assert(!second.isNew, 'second upsert should not be new')
    assertEqual(second.id, first.id, 'stable canonical id')
    assertEqual(repos.messages.count(), 1, 'message count stays 1')
  })

  await s.check('thread recompute', () => {
    const msg = repos.messages.get(canonicalId as never)
    assert(msg, 'message missing')
    const thread = repos.threads.get(msg!.threadId)
    assert(thread, 'thread missing')
    assertEqual(thread!.messageCount, 1, 'thread message count')
    assertEqual(thread!.unreadCount, 1, 'thread unread count')
  })

  await s.check('FTS keyword search finds the message', () => {
    const hits = repos.search.ftsSearch('deposit lease', 10)
    assert(hits.length >= 1, 'no FTS hits')
    assertEqual(hits[0].messageId, canonicalId as never, 'FTS returns our message')
  })

  await s.check('vec KNN search finds the message', () => {
    const vec = Array.from({ length: dim }, (_, i) => (i === 0 ? 1 : 0.01))
    repos.search.upsertVec(canonicalId as never, vec, 'hash', dim)
    repos.messages.markEmbedded(canonicalId as never, true)
    const hits = repos.search.vecSearch(vec, 5)
    assert(hits.length >= 1, 'no vec hits')
    assertEqual(hits[0].messageId, canonicalId as never, 'vec returns our message')
    assert(hits[0].distance < 0.001, `distance should be ~0, got ${hits[0].distance}`)
  })

  await s.check('label assign + read back', () => {
    const labelId = repos.labels.ensureLabel({ accountId: null, name: 'Action needed', kind: 'system' })
    repos.labels.assign(canonicalId as never, labelId, 'ai', 0.92)
    const labels = repos.labels.listForMessage(canonicalId as never)
    assert(
      labels.some((l) => l.name === 'Action needed' && l.source === 'ai' && l.confidence === 0.92),
      'label not assigned correctly'
    )
  })

  await s.check('sync_state save + mailbox version bump', () => {
    const v0 = repos.syncState.save(accountId, { cursor: 'cursor-1', phase: 'incremental', bumpVersion: true })
    assertEqual(v0, 1, 'first version')
    const v1 = repos.syncState.save(accountId, { cursor: 'cursor-2', bumpVersion: true })
    assertEqual(v1, 2, 'second version')
    const st = repos.syncState.get(accountId)
    assertEqual(st!.cursor, 'cursor-2', 'cursor persisted')
    assertEqual(st!.phase, 'incremental', 'phase persisted across partial save')
  })

  await s.check('draft upsert/get round-trips (cc/bcc/attachments preserved)', () => {
    const d = repos.drafts.upsert({
      accountId,
      mode: 'reply',
      to: [{ email: 'a@x.com' }],
      cc: [{ email: 'c@x.com' }],
      bcc: [{ email: 'b@x.com' }],
      subject: 'hi',
      bodyText: 'body',
      bodyHtml: '<p>body</p>',
      attachments: [{ id: 'att-0', filename: 'f.pdf', mimeType: 'application/pdf', size: 0 }]
    })
    const got = repos.drafts.get(d.id)
    assert(got, 'draft not found')
    assertEqual(got!.cc[0]?.email, 'c@x.com', 'cc roundtrip')
    assertEqual(got!.bcc[0]?.email, 'b@x.com', 'bcc roundtrip')
    assertEqual(got!.attachments.length, 1, 'attachments roundtrip')
    // setProviderDraftId must NOT clobber cc/bcc/html/attachments.
    repos.drafts.setProviderDraftId(d.id, 'prov-draft-1')
    const after = repos.drafts.get(d.id)
    assertEqual(after!.providerDraftId, 'prov-draft-1', 'provider id persisted')
    assertEqual(after!.cc[0]?.email, 'c@x.com', 'cc survives setProviderDraftId')
    assertEqual(after!.bcc[0]?.email, 'b@x.com', 'bcc survives setProviderDraftId')
    assertEqual(after!.bodyHtml, '<p>body</p>', 'html survives setProviderDraftId')
    assertEqual(after!.attachments.length, 1, 'attachments survive setProviderDraftId')
  })

  await s.check('outbox enqueue persists + claimNext is atomic', () => {
    const id = repos.outbox.enqueue({
      accountId,
      draftId: null,
      payload: { to: [{ email: 'a@x.com' }], subject: 'q', bodyText: 'b' }
    })
    assert(repos.outbox.list('queued').some((o) => o.id === id), 'queued row not persisted')
    const claimed = repos.outbox.claimNext()
    assert(claimed && claimed.id === id, 'claimNext did not return the queued row')
    assertEqual(claimed!.status, 'sending', 'claimed row flipped to sending')
    assertEqual(claimed!.payload.subject, 'q', 'payload roundtrip')
    assert(repos.outbox.claimNext() === null, 'claimNext should not re-claim a sending row')
    repos.outbox.markSent(id)
    assert(repos.outbox.list('sent').some((o) => o.id === id), 'markSent not persisted')
  })

  await s.check('outbox requeueStuck recovers a row orphaned mid-send (crash recovery)', () => {
    const id = repos.outbox.enqueue({
      accountId,
      draftId: null,
      payload: { to: [{ email: 'a@x.com' }], subject: 'q2', bodyText: 'b' }
    })
    // Simulate a crash between claimNext() (flip to 'sending') and markSent/markFailed: the row is
    // now stuck in 'sending', invisible to claimNext, so it would never retry without recovery.
    const claimed = repos.outbox.claimNext()
    assert(claimed && claimed.id === id, 'claimNext did not return the queued row')
    assertEqual(claimed!.status, 'sending', 'claimed row flipped to sending')
    repos.outbox.requeueStuck()
    assert(repos.outbox.list('queued').some((o) => o.id === id), 'requeueStuck did not restore the stuck row to queued')
    const reclaimed = repos.outbox.claimNext()
    assert(reclaimed && reclaimed.id === id, 'requeued row must be claimable again')
  })

  await s.check('pending_local_writes suppression round-trips + TTL sweep', () => {
    const fp = 'fp-test-1'
    repos.pendingWrites.add(fp, Date.now() - 10 * 60_000)
    assert(repos.pendingWrites.has(fp), 'fingerprint not persisted')
    repos.pendingWrites.delete(fp)
    assert(!repos.pendingWrites.has(fp), 'fingerprint not consumed')
    repos.pendingWrites.add('fp-old', Date.now() - 10 * 60_000)
    repos.pendingWrites.add('fp-new', Date.now())
    repos.pendingWrites.sweepOlderThan(Date.now() - 5 * 60_000)
    assert(!repos.pendingWrites.has('fp-old'), 'stale fingerprint not swept')
    assert(repos.pendingWrites.has('fp-new'), 'fresh fingerprint wrongly swept')
  })

  await s.check('snooze hides a thread from the inbox; due sweep re-surfaces it', () => {
    const msg = repos.messages.get(canonicalId as never)
    assert(msg, 'message missing')
    const threadId = msg!.threadId
    const inInbox = (): boolean => repos.threads.list({ folder: 'inbox' }).some((t) => t.id === threadId)
    const inSnoozed = (): boolean => repos.threads.list({ snoozed: true }).some((t) => t.id === threadId)
    assert(inInbox(), 'thread should start in inbox')

    // Snooze 1h into the future: drops out of inbox, shows in the Snoozed view.
    repos.threads.snooze(threadId, Date.now() + 3600_000)
    assert(!inInbox(), 'snoozed thread must not appear in inbox')
    assert(inSnoozed(), 'snoozed thread must appear in the Snoozed view')

    // Re-arm to a PAST wake time: the window has passed (listDueSnoozed returns it) and it no longer
    // counts as snoozed, so it re-surfaces in non-snoozed listings even before the sweep clears the row.
    repos.threads.snooze(threadId, Date.now() - 1000)
    assert(
      repos.threads.listDueSnoozed(Date.now()).includes(threadId),
      'expired snooze must be in the due-sweep set'
    )
    assert(inInbox(), 'expired snooze must re-surface in inbox')
    assert(!inSnoozed(), 'expired snooze must drop out of the Snoozed view')

    // The sweep clears the snooze marker entirely (NULL) so the row is no longer due.
    repos.threads.unsnooze(threadId)
    assert(repos.threads.listDueSnoozed(Date.now()).length === 0, 'unsnooze must clear the due set')
    assert(inInbox(), 'thread stays in inbox after unsnooze')
  })

  await s.check('mail-to-self (extraFolders) shows in BOTH inbox and sent', () => {
    // Gmail files a message-to-self under both SENT and INBOX. The provider reports the primary
    // folder as 'sent' plus an 'inbox' extra placement; storage must surface it in each listing.
    const selfThread = asProviderThreadId('g-thr-self')
    const res = repos.messages.upsert({
      accountId,
      providerId: asProviderMessageId('g-msg-self'),
      providerThreadId: selfThread,
      internetMessageId: '<self@mail>',
      from: { name: 'Ahmed', email: 'ahmed@gmail.com' },
      to: [{ email: 'ahmed@gmail.com' }],
      cc: [],
      subject: 'Note to self',
      snippet: 'remember the deposit',
      bodyText: 'remember the deposit',
      bodyHtml: null,
      date: Date.now(),
      isRead: false,
      isStarred: false,
      folder: 'sent',
      extraFolders: ['inbox'],
      attachments: []
    })
    const tid = res.threadId
    const inFolder = (f: 'inbox' | 'sent'): boolean =>
      repos.threads.list({ folder: f }).some((t) => t.id === tid)
    assert(inFolder('sent'), 'mail-to-self must appear in Sent')
    assert(inFolder('inbox'), 'mail-to-self must appear in Inbox')
    // And it counts toward the unread badge (it is unread + in inbox).
    assert(repos.threads.inboxUnreadTotal([accountId]) >= 1, 'mail-to-self must count toward inbox unread')
  })

  await s.check('one-shot reminder fires exactly once (markFired excludes from listDue)', () => {
    const r = repos.reminders.create({
      title: 'Pay the deposit',
      kind: 'at',
      dueAt: Date.now() - 1000,
      note: 'due now'
    })
    assert(
      repos.reminders.listDue(Date.now()).some((x) => x.id === r.id),
      'due reminder must appear in listDue before firing'
    )
    repos.reminders.markFired(r.id)
    assert(
      !repos.reminders.listDue(Date.now()).some((x) => x.id === r.id),
      'fired reminder must NOT re-appear in listDue (no perpetual re-fire)'
    )
    const stored = repos.reminders.list().find((x) => x.id === r.id)
    assert(stored?.firedAt != null, 'fired_at must be stamped')
  })

  await s.check('dismissed nudge CAN re-raise on a new event (dedupe scoped to active rows)', () => {
    const key = 'selftest-nudge-key'
    const first = repos.nudges.upsert({ kind: 'action_needed', title: 'a', detail: 'd', dedupeKey: key })
    assert(first, 'first nudge should be created')
    // Same key while still active: deduped (no second nudge).
    const dup = repos.nudges.upsert({ kind: 'action_needed', title: 'a', detail: 'd', dedupeKey: key })
    assert(dup === null, 'active dedupe must suppress a duplicate')
    assert(repos.nudges.listActive().some((n) => n.id === first!.id), 'nudge should be active')

    // Dismiss, then the SAME key must be allowed to raise again on a new triggering event.
    repos.nudges.dismiss(first!.id)
    assert(!repos.nudges.listActive().some((n) => n.id === first!.id), 'dismissed nudge must leave active set')
    const reraised = repos.nudges.upsert({ kind: 'action_needed', title: 'a2', detail: 'd2', dedupeKey: key })
    assert(reraised, 'a dismissed nudge key must be able to re-raise')
    assert(reraised!.id !== first!.id, 're-raised nudge must be a fresh row')
  })

  db.close()
  try {
    rmSync(dbFile, { force: true })
    rmSync(`${dbFile}-wal`, { force: true })
    rmSync(`${dbFile}-shm`, { force: true })
  } catch {
    /* ignore */
  }
  return s
}
