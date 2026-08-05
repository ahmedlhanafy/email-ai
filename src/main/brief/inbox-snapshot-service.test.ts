import { describe, expect, it, vi } from 'vitest'
import {
  asAccountId,
  asMessageId,
  asProviderMessageId,
  asThreadId
} from '@shared/domain/ids'
import type { Account, Message, Thread } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import { InboxSnapshotService } from './inbox-snapshot-service'
import { CatchMeUpService } from '../catchup/catchup-service'

const accountId = asAccountId('account-1')

function message(thread: Thread, overrides: Partial<Message> = {}): Message {
  return {
    id: asMessageId(`message-${thread.id}`),
    accountId,
    threadId: thread.id,
    providerId: asProviderMessageId(`provider-${thread.id}`),
    internetMessageId: null,
    from: { name: 'Sender', email: 'sender@example.com' },
    to: [{ email: 'me@example.com' }],
    cc: [],
    subject: thread.subject,
    snippet: thread.snippet,
    bodyText: thread.snippet,
    bodyHtml: null,
    date: thread.lastDate,
    isRead: thread.unreadCount === 0,
    isStarred: false,
    folder: 'inbox',
    labels: thread.labels,
    attachments: [],
    hasEmbedding: false,
    ...overrides
  }
}

function thread(id: string, label: string, unreadCount = 1): Thread {
  return {
    id: asThreadId(id),
    accountId,
    subject: `Subject ${id}`,
    participants: [{ email: 'sender@example.com' }],
    lastDate: Date.now() - 60_000,
    messageCount: 1,
    unreadCount,
    snippet: label === 'Action needed' ? 'Please review this by tomorrow.' : 'Weekly edition',
    labels: [
      {
        labelId: `${label}-id` as Thread['labels'][number]['labelId'],
        name: label,
        source: 'ai',
        confidence: 0.9,
        color: null
      }
    ],
    snoozeUntil: null
  }
}

function fixture(): {
  snapshot: InboxSnapshotService
  repos: Repositories
  actionThread: Thread
  newsletterThread: Thread
} {
  const actionThread = thread('thread-action', 'Action needed')
  const newsletterThread = thread('thread-newsletter', 'Newsletter')
  const messages = new Map([
    [actionThread.id, [message(actionThread)]],
    [newsletterThread.id, [message(newsletterThread)]]
  ])
  const account = {
    id: accountId,
    email: 'me@example.com',
    aliases: [],
    kind: 'mock-google',
    family: 'google',
    displayName: 'Me',
    signature: null,
    createdAt: 0,
    demoPersona: null
  } satisfies Account
  const repos = {
    threads: { list: vi.fn(() => [actionThread, newsletterThread]) },
    messages: {
      listByThread: vi.fn((id) => messages.get(id) ?? []),
      get: vi.fn((id) => [...messages.values()].flat().find((item) => item.id === id) ?? null)
    },
    accounts: { list: vi.fn(() => [account]) },
    briefDismissals: { dismissedKeys: vi.fn(() => new Set<string>()) }
  } as unknown as Repositories
  return { snapshot: new InboxSnapshotService(repos), repos, actionThread, newsletterThread }
}

describe('InboxSnapshotService', () => {
  it('builds one shared, account-scoped thread snapshot for Brief and catch-up', async () => {
    const { snapshot, repos, actionThread } = fixture()
    const result = snapshot.getSnapshot({ accountIds: [accountId], windowHours: 24 })

    expect(repos.threads.list).toHaveBeenCalledWith({
      accountIds: [accountId],
      folder: 'inbox',
      limit: 150
    })
    expect(result.pulse).toMatchObject({
      newThreads: 2,
      needsAttention: 1,
      awaitingReply: 0,
      fyiThreads: 1,
      unreadNewsletters: 1
    })
    expect(result.candidates.find((item) => item.threadId === actionThread.id)).toMatchObject({
      slot: 'pending',
      deadlinePhrase: expect.any(String)
    })

    const digest = await new CatchMeUpService(snapshot).getDigest({
      accountIds: [accountId],
      sinceHours: 24
    })
    expect(digest.usedLLM).toBe(false)
    expect(digest.newCount).toBe(result.pulse.newThreads)
    expect(digest.groups.map((group) => group.key)).toEqual(['Action needed', 'Newsletter'])
  })

  it('reserves bounded Brief candidates for FYI when pending mail would otherwise fill the cap', () => {
    const actionThreads = Array.from({ length: 24 }, (_, index) =>
      thread(`thread-action-${index}`, 'Action needed')
    )
    const newsletterThreads = Array.from({ length: 6 }, (_, index) =>
      thread(`thread-newsletter-${index}`, 'Newsletter')
    )
    const threads = [...actionThreads, ...newsletterThreads]
    const messages = new Map(threads.map((value) => [value.id, [message(value)]]))
    const account = {
      id: accountId,
      email: 'me@example.com',
      aliases: [],
      kind: 'mock-google',
      family: 'google',
      displayName: 'Me',
      signature: null,
      createdAt: 0,
      demoPersona: null
    } satisfies Account
    const repos = {
      threads: { list: vi.fn(() => threads) },
      messages: {
        listByThread: vi.fn((id) => messages.get(id) ?? []),
        get: vi.fn((id) => [...messages.values()].flat().find((value) => value.id === id) ?? null)
      },
      accounts: { list: vi.fn(() => [account]) },
      briefDismissals: { dismissedKeys: vi.fn(() => new Set<string>()) }
    } as unknown as Repositories

    const result = new InboxSnapshotService(repos).getSnapshot({ windowHours: 24 })

    expect(result.candidates).toHaveLength(18)
    expect(result.candidates.filter((candidate) => candidate.slot === 'fyi')).toHaveLength(4)
    expect(result.pulse).toMatchObject({ needsAttention: 24, fyiThreads: 6, unreadNewsletters: 6 })
    expect(
      result.candidates
        .filter((candidate) => candidate.slot === 'fyi')
        .every((candidate) => !candidate.tags.includes('Needs attention'))
    ).toBe(true)
  })
})
