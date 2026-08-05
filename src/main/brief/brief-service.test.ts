import { describe, expect, it, vi } from 'vitest'
import { asMessageId, asThreadId } from '@shared/domain/ids'
import type { AIService } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import type { Logger } from '../core/logger'
import type { Repositories } from '../storage/repositories'
import { BriefService } from './brief-service'
import type { InboxSnapshot, InboxSnapshotService } from './inbox-snapshot-service'

const snapshot: InboxSnapshot = {
  generatedAt: Date.now(),
  signature: 'one',
  recentItems: [],
  pulse: {
    windowHours: 24,
    newThreads: 1,
    needsAttention: 1,
    awaitingReply: 0,
    fyiThreads: 0,
    unreadNewsletters: 0
  },
  candidates: [
    {
      id: 0,
      threadId: asThreadId('thread-1'),
      messageId: asMessageId('message-1'),
      fromName: 'Sam',
      subject: 'Approve the launch plan',
      snippet: 'Can you review this by tomorrow?',
      slot: 'pending',
      aiCategory: 'Action needed',
      tags: ['Needs attention', 'Has a deadline'],
      ageMs: 60_000,
      unread: true,
      deadlinePhrase: 'review this by tomorrow',
      waitingSince: Date.now() - 60_000,
      score: 100
    }
  ]
}

function service(chat: AIService['chat']): {
  brief: BriefService
  chatMock: ReturnType<typeof vi.fn>
} {
  const repos = {
    briefDismissals: { dismiss: vi.fn(), undismiss: vi.fn() }
  } as unknown as Repositories
  const snapshots = { getSnapshot: vi.fn(() => snapshot) } as unknown as InboxSnapshotService
  const chatMock = vi.fn(chat)
  const ai = { chat: chatMock } as unknown as AIService
  const log = { warn: vi.fn() } as unknown as Logger
  return { brief: new BriefService(repos, snapshots, ai, log), chatMock }
}

describe('BriefService', () => {
  it('uses the low-cost Utility role and grounds a healthy model response', async () => {
    const { brief, chatMock } = service(async () =>
      JSON.stringify({
        lede: 'One item needs you.',
        hero: 0,
        heroTitle: 'Review the launch plan',
        pending: [],
        awaiting: [],
        fyi: []
      })
    )

    const result = await brief.getBrief({})
    expect(result.aiAvailable).toBe(true)
    if (!result.aiAvailable) throw new Error('expected brief')
    expect(result.brief.usedLLM).toBe(true)
    expect(result.brief.hero).toMatchObject({ threadId: asThreadId('thread-1') })
    expect(chatMock.mock.calls[0]?.[1]).toMatchObject({ role: 'small', feature: 'brief' })
  })

  it.each([
    ['unavailable', async () => Promise.reject(new NoChatBackendError())],
    ['invalid', async () => 'not json']
  ])('returns a grounded fallback when Utility synthesis is %s', async (_name, chat) => {
    const { brief } = service(chat)
    const result = await brief.getBrief({})
    expect(result.aiAvailable).toBe(true)
    if (!result.aiAvailable) throw new Error('expected fallback')
    expect(result.brief.usedLLM).toBe(false)
    expect(result.brief.pending[0]).toMatchObject({
      title: 'Approve the launch plan',
      fromName: 'Sam'
    })
    expect(result.brief.pulse.needsAttention).toBe(1)
  })

  it('passes cancellation to the Utility request and falls back cleanly when aborted', async () => {
    const { brief, chatMock } = service(async (_messages, opts) => {
      if (opts?.signal?.aborted) {
        const error = new Error('aborted')
        error.name = 'AbortError'
        throw error
      }
      return ''
    })
    const controller = new AbortController()
    controller.abort()

    const result = await brief.getBrief({ signal: controller.signal })
    expect(result.aiAvailable).toBe(true)
    if (!result.aiAvailable) throw new Error('expected fallback')
    expect(result.brief.usedLLM).toBe(false)
    expect(chatMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal)
  })

  it('refreshes grounded background data without spending a synthesis call', async () => {
    const { brief, chatMock } = service(async () => '')
    const result = await brief.getBrief({ localOnly: true })
    expect(result.aiAvailable).toBe(true)
    if (!result.aiAvailable) throw new Error('expected fallback')
    expect(result.brief.usedLLM).toBe(false)
    expect(chatMock).not.toHaveBeenCalled()
  })
})
