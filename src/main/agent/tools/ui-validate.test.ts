import { describe, expect, it } from 'vitest'
import { asAccountId, asMessageId, asThreadId } from '@shared/domain/ids'
import type { UiBlock } from '@shared/domain/ui-dsl'
import type { Repositories } from '../../storage/repositories'
import { groundBlocks, presentInputSchema } from './ui-validate'

describe('presentInputSchema', () => {
  it('rejects the removed swipeable_cards block', () => {
    expect(
      presentInputSchema.safeParse({
        type: 'swipeable_cards',
        title: 'Needs attention',
        cards: []
      }).success
    ).toBe(false)
  })

  it('continues to accept grounded-card-shaped UI input', () => {
    expect(
      presentInputSchema.safeParse({
        type: 'email_card',
        threadId: 'thread-1',
        subject: 'Launch plan',
        from: 'Maya',
        date: 1
      }).success
    ).toBe(true)
  })

  it('accepts a compact email_list block', () => {
    expect(
      presentInputSchema.safeParse({
        type: 'email_list',
        title: 'Launch results',
        items: [
          {
            threadId: 'thread-1',
            from: 'Maya',
            subject: 'Launch plan',
            date: 1,
            badge: 'Needs reply'
          }
        ]
      }).success
    ).toBe(true)
  })

  it('hydrates email_list anchors from stored mail and drops rows outside account scope', () => {
    const allowedAccountId = asAccountId('account-allowed')
    const otherAccountId = asAccountId('account-other')
    const allowedThreadId = asThreadId('thread-allowed')
    const otherThreadId = asThreadId('thread-other')
    const allowedMessageId = asMessageId('message-allowed')
    const allowedThread = {
      id: allowedThreadId,
      accountId: allowedAccountId,
      subject: 'Stored launch plan',
      participants: [{ name: 'Maya Chen', email: 'maya@example.com' }],
      lastDate: 42,
      snippet: 'Stored thread snippet'
    }
    const otherThread = {
      id: otherThreadId,
      accountId: otherAccountId,
      subject: 'Private other-account mail',
      participants: [{ name: 'Other sender', email: 'other@example.com' }],
      lastDate: 41,
      snippet: 'Other snippet'
    }
    const allowedMessage = {
      id: allowedMessageId,
      threadId: allowedThreadId,
      accountId: allowedAccountId,
      from: { name: 'Maya Chen', email: 'maya@example.com' },
      subject: 'Stored launch plan',
      date: 42,
      snippet: 'Stored message snippet'
    }
    const repos = {
      threads: {
        get: (threadId: string) =>
          threadId === allowedThreadId
            ? allowedThread
            : threadId === otherThreadId
              ? otherThread
              : null
      },
      messages: {
        get: (messageId: string) => (messageId === allowedMessageId ? allowedMessage : null),
        listByThread: (threadId: string) =>
          threadId === allowedThreadId ? [allowedMessage] : []
      }
    } as unknown as Repositories
    const block: UiBlock = {
      type: 'email_list',
      title: 'Launch results',
      items: [
        {
          threadId: allowedThreadId,
          from: 'Invented sender',
          subject: 'Invented subject',
          date: 1,
          snippet: 'Invented snippet'
        },
        {
          threadId: otherThreadId,
          from: 'Other sender',
          subject: 'Other subject',
          date: 2
        }
      ]
    }

    expect(groundBlocks(block, repos, [allowedAccountId])).toMatchObject({
      type: 'email_list',
      items: [
        {
          threadId: allowedThreadId,
          messageId: allowedMessageId,
          from: 'Maya Chen',
          subject: 'Stored launch plan',
          date: 42,
          snippet: 'Stored message snippet'
        }
      ]
    })
  })
})
