import { describe, expect, it, vi } from 'vitest'
import { asAccountId, asMessageId, asProviderMessageId, asThreadId } from '@shared/domain/ids'
import type { Account, Message } from '@shared/domain/model'
import { NoChatBackendError, type AIService } from '../ai/types'
import type { Logger } from '../core/logger'
import type { Repositories } from '../storage/repositories'
import { ReplyNeedService } from './reply-need-service'

const threadId = asThreadId('thread-1')
const accountId = asAccountId('account-1')

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: asMessageId('message-1'),
    accountId,
    threadId,
    providerId: asProviderMessageId('provider-1'),
    internetMessageId: null,
    from: { name: 'Google', email: 'accounts-noreply@google.com' },
    to: [{ email: 'me@example.com' }],
    cc: [],
    subject: 'Security alert',
    snippet: '',
    bodyText:
      'You allowed OpenAI access to some of your Google Account data. Take a moment now to check your account activity and secure your account.',
    bodyHtml: null,
    date: Date.now(),
    isRead: false,
    isStarred: false,
    folder: 'inbox',
    labels: [],
    attachments: [],
    hasEmbedding: false,
    unsubscribe: undefined,
    ...overrides
  }
}

function service(
  latest: Message,
  chat: AIService['chat']
): { service: ReplyNeedService; chat: ReturnType<typeof vi.fn> } {
  const account = {
    id: accountId,
    email: 'me@example.com',
    aliases: ['alias@example.com']
  } as Account
  const repos = {
    messages: { listByThread: vi.fn(() => [latest]) },
    accounts: { get: vi.fn(() => account) }
  } as unknown as Repositories
  const chatMock = vi.fn(chat)
  const ai = { chat: chatMock } as unknown as AIService
  const log = { warn: vi.fn() } as unknown as Logger
  return { service: new ReplyNeedService(repos, ai, log), chat: chatMock }
}

describe('ReplyNeedService', () => {
  it('suppresses an external security action without asking the model', async () => {
    const { service: classifier, chat } = service(message(), async () =>
      JSON.stringify({ needsReply: true, reason: 'security action requested' })
    )

    await expect(classifier.classify(threadId)).resolves.toEqual({
      needsReply: false,
      reason: 'action outside email'
    })
    expect(chat).not.toHaveBeenCalled()
  })

  it('tells the model that actionable mail is not automatically reply-needed', async () => {
    const latest = message({
      from: { name: 'Updates', email: 'updates@example.com' },
      subject: 'Weekly status',
      bodyText: 'The project remains on schedule.'
    })
    const { service: classifier, chat } = service(latest, async () =>
      JSON.stringify({ needsReply: false, reason: 'account action' })
    )

    await expect(classifier.classify(threadId)).resolves.toMatchObject({ needsReply: false })
    const modelMessages = chat.mock.calls[0]?.[0]
    expect(modelMessages[0].content).toContain('Actionable does NOT mean reply-needed')
    expect(modelMessages[0].content).toContain('Check your account activity and secure your account')
  })

  it('allows an explicit response request to win over an external action cue', async () => {
    const latest = message({
      from: { name: 'Sam', email: 'sam@example.com' },
      subject: 'Account review',
      bodyText: 'Please check the account activity, then reply and let me know what you find.'
    })
    const { service: classifier } = service(latest, async () =>
      JSON.stringify({ needsReply: false, reason: 'account action' })
    )

    await expect(classifier.classify(threadId)).resolves.toMatchObject({
      needsReply: true,
      reason: 'asks for a response'
    })
  })

  it('does not treat booking through a link as reply-needed', async () => {
    const latest = message({
      from: { name: 'Recruiting', email: 'notifications@example.com' },
      subject: 'Choose your interview time',
      bodyText: 'Please use the link below to book a time for your interview.'
    })
    const { service: classifier, chat } = service(latest, async () =>
      JSON.stringify({ needsReply: true })
    )

    await expect(classifier.classify(threadId)).resolves.toMatchObject({
      needsReply: false,
      reason: 'action outside email'
    })
    expect(chat).not.toHaveBeenCalled()
  })

  it('treats a direct question about completing a form as an external action, not a reply', async () => {
    const latest = message({
      from: { name: 'HR Portal', email: 'notifications@example.com' },
      subject: 'Onboarding form',
      bodyText: 'Can you complete the form by Friday?'
    })
    const { service: classifier, chat } = service(latest, async () =>
      JSON.stringify({ needsReply: true, reason: 'direct question' })
    )

    await expect(classifier.classify(threadId)).resolves.toMatchObject({
      needsReply: false,
      reason: 'action outside email'
    })
    expect(chat).not.toHaveBeenCalled()
  })

  it('suppresses an Amazon refund confirmation without generating an acknowledgement', async () => {
    const latest = message({
      from: { name: 'Amazon.com', email: 'return@amazon.com' },
      subject: 'Advance refund issued for decorUhome Beige Faux Linen....',
      bodyText:
        'Hello Ahmed, Your refund was issued. $22.07 will be credited to your Visa by Jul 31. View refund summary. Return summary. Refund subtotal $22.07. Total refund $22.07.'
    })
    const { service: classifier, chat } = service(latest, async () =>
      JSON.stringify({ needsReply: true, reason: 'acknowledge refund' })
    )

    await expect(classifier.classify(threadId)).resolves.toEqual({
      needsReply: false,
      reason: 'transactional notification'
    })
    expect(chat).not.toHaveBeenCalled()
  })

  it('suppresses a USPS delivery notification despite automated feedback copy', async () => {
    const latest = message({
      from: {
        name: 'USPS Informed Delivery',
        email: 'USPSInformeddelivery@email.informeddelivery.usps.com'
      },
      subject: 'Your Mail Was Delivered Fri, Jul 24',
      bodyText:
        'Mail Delivery Notification. Your mail has been delivered today, July 24. View Dashboard. We value your feedback as we seek to improve this feature. After checking your mailbox, please tell us about your experience with this notification.'
    })
    const { service: classifier, chat } = service(latest, async () =>
      JSON.stringify({ needsReply: true, reason: 'feedback requested' })
    )

    await expect(classifier.classify(threadId)).resolves.toEqual({
      needsReply: false,
      reason: 'transactional notification'
    })
    expect(chat).not.toHaveBeenCalled()
  })

  it('keeps an explicit reply request even when the message mentions a refund', async () => {
    const latest = message({
      from: { name: 'Sam', email: 'sam@example.com' },
      subject: 'Refund issued',
      bodyText: 'Your refund was issued. Please reply to confirm that you received this message.'
    })
    const { service: classifier } = service(latest, async () =>
      JSON.stringify({ needsReply: false, reason: 'refund notice' })
    )

    await expect(classifier.classify(threadId)).resolves.toMatchObject({
      needsReply: true,
      reason: 'asks for a response'
    })
  })

  it('falls back to a direct question when the model is unavailable', async () => {
    const latest = message({
      from: { name: 'Sam', email: 'sam@example.com' },
      subject: 'Document review',
      bodyText: 'Can you review the attached document by Friday?'
    })
    const { service: classifier } = service(latest, async () => {
      throw new NoChatBackendError()
    })

    await expect(classifier.classify(threadId)).resolves.toMatchObject({
      needsReply: true,
      reason: 'contains a question'
    })
  })

  it('falls back to a real response cue when model output is invalid', async () => {
    const latest = message({
      from: { name: 'Sam', email: 'sam@example.com' },
      subject: 'Proposal',
      bodyText: 'Please reply and let me know your decision by Friday.'
    })
    const { service: classifier } = service(latest, async () => 'not json')

    await expect(classifier.classify(threadId)).resolves.toMatchObject({
      needsReply: true,
      reason: 'asks for a response'
    })
  })

  it('code-gates messages sent from the account or an alias', async () => {
    const latest = message({ from: { email: 'ALIAS@example.com' } })
    const { service: classifier, chat } = service(latest, async () =>
      JSON.stringify({ needsReply: true })
    )

    await expect(classifier.classify(threadId)).resolves.toEqual({
      needsReply: false,
      reason: 'latest message is mine'
    })
    expect(chat).not.toHaveBeenCalled()
  })
})
