import { describe, expect, it } from 'vitest'
import { asMessageId, asThreadId } from '@shared/domain/ids'
import type { Brief, BriefItem } from '@shared/domain/brief'
import { directActionFor, landingQueues, relativeAge } from './CompanionTab'

const item = (id: string, overrides: Partial<BriefItem> = {}): BriefItem => ({
  threadId: asThreadId(`thread-${id}`),
  messageId: asMessageId(`message-${id}`),
  title: `Subject ${id}`,
  summary: `Summary ${id}`,
  fromName: `Sender ${id}`,
  slot: 'pending',
  reasonTags: ['Needs attention'],
  deadline: null,
  actionVerb: 'Review',
  waitingSince: 1,
  score: 1,
  ...overrides
})

const brief = (hero: BriefItem | null, pending: BriefItem[]): Brief => ({
  generatedAt: 1,
  eyebrow: 'Saturday Morning',
  lede: 'A grounded brief.',
  hero,
  pending,
  awaiting: [],
  fyi: [],
  counts: { total: pending.length + (hero ? 1 : 0), pending: pending.length, awaiting: 0, fyi: 0 },
  pulse: {
    windowHours: 24,
    newThreads: 2,
    needsAttention: 2,
    awaitingReply: 0,
    fyiThreads: 0,
    unreadNewsletters: 0
  },
  usedLLM: false
})

describe('Companion action queue', () => {
  it('promotes the hero and excludes it from the three-item Up next queue', () => {
    const hero = item('hero', { slot: 'hero' })
    const pending = [item('one'), item('two'), item('three'), item('four')]

    expect(landingQueues(brief(hero, pending))).toEqual({ primary: hero, upNext: pending.slice(0, 3) })
  })

  it('promotes the first pending item when the local-only brief has no model-authored hero', () => {
    const pending = [item('one'), item('two')]

    expect(landingQueues(brief(null, pending))).toEqual({ primary: pending[0], upNext: [pending[1]] })
  })

  it('preserves grounded contextual actions and fills their thread/message anchors', () => {
    const grounded = item('link', {
      actions: [{ kind: 'link', label: 'Check in', url: 'https://example.com/check-in' }]
    })

    expect(directActionFor(grounded)).toEqual({
      kind: 'link',
      label: 'Check in',
      url: 'https://example.com/check-in',
      threadId: grounded.threadId,
      messageId: grounded.messageId
    })
  })

  it('opens review items but starts an editable reply for explicit reply verbs', () => {
    expect(directActionFor(item('review'))).toMatchObject({ kind: 'open', label: 'Review' })
    expect(directActionFor(item('reply', { actionVerb: 'Reply' }))).toMatchObject({
      kind: 'reply',
      label: 'Reply'
    })
  })

  it('formats compact deterministic ages for the folded sections', () => {
    const now = 10 * 24 * 3600_000
    expect(relativeAge(now - 30_000, now)).toBe('just now')
    expect(relativeAge(now - 3 * 3600_000, now)).toBe('3h ago')
    expect(relativeAge(now - 2 * 24 * 3600_000, now)).toBe('2d ago')
  })
})
