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
import { familyOf, AI_LABELS, type Account } from '@shared/domain/model'

export async function storageSuite(log: Logger): Promise<Suite> {
  const s = new Suite('storage', log)
  const dbFile = join(tmpdir(), `email-ai-selftest-${ulid()}.db`)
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
    createdAt: Date.now()
  }

  await s.check('account upsert + read', () => {
    repos.accounts.upsert(account)
    const got = repos.accounts.get(accountId)
    assert(got, 'account not found')
    assertEqual(got!.email, 'ahmed@gmail.com', 'email roundtrip')
  })

  await s.check('AI labels seeded (7)', () => {
    repos.labels.ensureAiLabels()
    const sys = repos.labels.listAll().filter((l) => l.kind === 'system')
    assertEqual(sys.length, AI_LABELS.length, 'system label count')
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
    repos.search.upsertVec(canonicalId as never, vec)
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
