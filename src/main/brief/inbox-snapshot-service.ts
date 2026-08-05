import type { AccountId } from '@shared/domain/ids'
import type { BriefItem, BriefPulse, BriefSlot } from '@shared/domain/brief'
import type { DigestItem } from '@shared/domain/digest'
import { selfAddressSet, type Message } from '@shared/domain/model'
import type { UiAction } from '@shared/domain/ui-dsl'
import type { Repositories } from '../storage/repositories'
import { extractActions } from '../extract/action-extractor'

const FYI_CATEGORIES = new Set(['Newsletter', 'Social', 'FYI', 'Receipt'])
const AI_CATEGORIES = new Set([
  'Action needed',
  'Awaiting reply',
  'Meeting',
  'Receipt',
  'Newsletter',
  'Social',
  'FYI'
])

const HOUR_MS = 3600_000
const DAY_MS = 24 * HOUR_MS
const MAX_INBOX_THREADS = 150
export const MAX_BRIEF_CANDIDATES = 18
const RESERVED_AWAITING = 4
const RESERVED_FYI = 4
const SNIPPET_CAP = 200

const DEADLINE_RE =
  /\b(by|before|due|deadline|EOD|end of day|tomorrow|today|asap|urgent|blocking|sign-?off|respond by)\b/i
const ESCALATION_RE = /(blocking|blocked|sign-?off|urgent|asap)/i
const ACCOUNT_NOTICE_RE =
  /\b(verify (your |the )?(account|identity|email|sign-?in|device|it was you)|verification code|new (sign-?in|device sign|log-?in)|we noticed a new (sign-?in|device|log-?in)|signed in (from|on a)|security alert|suspicious (sign-?in|activity|log-?in)|unusual (sign-?in|activity|log-?in)|confirm (your |it was )?(you|email|account|identity)|password (reset|change|was changed)|reset your password|two-?factor|one-?time (code|password|passcode)|\bOTP\b|was this you)\b/i

/** One deterministic, grounded inbox candidate shared by Brief, catch-up, and Companion. */
export interface InboxCandidate {
  id: number
  threadId: BriefItem['threadId']
  messageId: BriefItem['messageId']
  fromName: string
  subject: string
  snippet: string
  slot: BriefSlot
  aiCategory: string | null
  tags: string[]
  ageMs: number
  unread: boolean
  deadlinePhrase: string | null
  waitingSince: number
  score: number
  primaryAction?: { action: UiAction; category: string; defaultLabel: string }
}

export interface InboxSnapshot {
  generatedAt: number
  /** Changes whenever a grounded item or its visible state changes. */
  signature: string
  /** Ranked and bounded candidates suitable for a single brief model call. */
  candidates: InboxCandidate[]
  /** One latest-message item per recent inbox thread, used by the catch-up delta view. */
  recentItems: DigestItem[]
  pulse: BriefPulse
}

/**
 * Shared, model-free inbox understanding. It owns all retrieval, slotting, scoring, counts, and
 * grounded action extraction used by Brief and catch-up so those surfaces cannot drift or pay twice
 * to rediscover the same mailbox state.
 */
export class InboxSnapshotService {
  constructor(private repos: Repositories) {}

  getSnapshot(opts: { accountIds?: AccountId[]; windowHours?: number }): InboxSnapshot {
    const now = Date.now()
    const windowHours = opts.windowHours ?? 24
    const since = now - windowHours * HOUR_MS
    const threads = this.repos.threads.list({
      accountIds: opts.accountIds,
      folder: 'inbox',
      limit: MAX_INBOX_THREADS
    })
    const scopedAccounts = opts.accountIds
      ? this.repos.accounts.list().filter((account) => opts.accountIds!.includes(account.id))
      : this.repos.accounts.list()
    const selfSet = selfAddressSet(scopedAccounts)
    const dismissed = this.repos.briefDismissals.dismissedKeys()

    const allCandidates: InboxCandidate[] = []
    const recentItems: DigestItem[] = []
    const signatureParts: string[] = []
    let unreadNewsletters = 0

    for (const thread of threads) {
      const messages = this.repos.messages
        .listByThread(thread.id, opts.accountIds)
        .slice()
        .sort((a, b) => a.date - b.date)
      if (messages.length === 0) continue

      const last = messages[messages.length - 1]
      const aiCategory =
        thread.labels.find((label) => label.source !== 'manual' && AI_CATEGORIES.has(label.name))?.name ??
        null
      const unread = thread.unreadCount > 0
      signatureParts.push(`${thread.id}:${last.id}:${unread ? 1 : 0}:${aiCategory ?? ''}`)

      if (unread && aiCategory === 'Newsletter') unreadNewsletters += 1
      if (last.date >= since) {
        recentItems.push({
          messageId: last.id,
          threadId: last.threadId,
          subject: last.subject,
          from: last.from.name ?? last.from.email,
          snippet: last.snippet,
          label: aiCategory,
          date: last.date
        })
      }

      if (dismissed.has(`${thread.id}:${last.id}`)) continue

      const isSelf = (message: Message): boolean => selfSet.has(message.from.email.toLowerCase())
      const lastIsInbound = !isSelf(last)
      const lastInbound = [...messages].reverse().find((message) => !isSelf(message)) ?? null
      const lastOutbound = [...messages].reverse().find((message) => isSelf(message)) ?? null
      const hasPriorInbound = messages.slice(0, -1).some((message) => !isSelf(message))
      const ageMs = now - last.date
      const directlyAddressed = last.to.some((address) => selfSet.has(address.email.toLowerCase()))
      const inboundText = lastInbound?.bodyText || lastInbound?.snippet || ''
      const deadlineMatch = inboundText.match(DEADLINE_RE)
      const deadlineCue = !!deadlineMatch
      const deadlinePhrase = deadlineMatch ? surroundingPhrase(inboundText, deadlineMatch) : null
      const accountNotice = lastIsInbound && ACCOUNT_NOTICE_RE.test(`${last.subject} ${inboundText}`)

      let slot: BriefSlot
      if (!lastIsInbound && hasPriorInbound && ageMs > DAY_MS) slot = 'awaiting'
      else if (accountNotice) slot = 'fyi'
      else if (lastIsInbound && (!aiCategory || !FYI_CATEGORIES.has(aiCategory))) slot = 'pending'
      else if (aiCategory && FYI_CATEGORIES.has(aiCategory)) slot = 'fyi'
      else continue

      const categoryBase =
        aiCategory === 'Action needed'
          ? 50
          : aiCategory === 'Awaiting reply'
            ? 20
            : aiCategory === 'Meeting'
              ? 15
              : 0
      const escalates = ESCALATION_RE.test(`${last.subject} ${thread.snippet}`)
      const score =
        categoryBase +
        (lastIsInbound ? 40 : 0) +
        (unread ? 15 : 0) +
        (deadlineCue ? 35 : 0) +
        (directlyAddressed ? 20 : 0) +
        Math.min((ageMs / DAY_MS) * 5, 30) +
        (escalates ? 25 : 0) +
        (accountNotice ? -120 : 0)

      const waitingSince =
        slot === 'pending'
          ? (lastInbound?.date ?? last.date)
          : slot === 'awaiting'
            ? (lastOutbound?.date ?? last.date)
            : last.date

      const tags: string[] = []
      if (accountNotice) tags.push('Account notice')
      else if (lastIsInbound && slot === 'pending') tags.push('Needs attention')
      if (slot === 'awaiting') tags.push('Waiting on them')
      if (deadlineCue) tags.push('Has a deadline')
      if (directlyAddressed) tags.push('Addressed to you')
      if (unread) tags.push('Unread')
      if (escalates && !accountNotice) tags.push('Flagged urgent')
      if (aiCategory && !accountNotice) tags.push(aiCategory)

      const fromAddress = (lastIsInbound ? lastInbound?.from : last.from) ?? last.from
      allCandidates.push({
        id: 0,
        threadId: thread.id,
        messageId: last.id,
        fromName: fromAddress.name || fromAddress.email,
        subject: last.subject || thread.subject,
        snippet: (thread.snippet || last.snippet || '').slice(0, SNIPPET_CAP),
        slot,
        aiCategory,
        tags,
        ageMs,
        unread,
        deadlinePhrase,
        waitingSince,
        score
      })
    }

    allCandidates.sort((a, b) => b.score - a.score)
    // Preserve the global priority ordering while reserving enough of the bounded model/context set
    // for the two quieter Companion sections. Without this, a busy inbox can fill all 18 slots with
    // pending items and incorrectly render Waiting/FYI as empty even though the full scan found them.
    const reserved = [
      ...allCandidates.filter((candidate) => candidate.slot === 'awaiting').slice(0, RESERVED_AWAITING),
      ...allCandidates.filter((candidate) => candidate.slot === 'fyi').slice(0, RESERVED_FYI)
    ]
    const reservedThreads = new Set(reserved.map((candidate) => candidate.threadId))
    const selected = [
      ...reserved,
      ...allCandidates
        .filter((candidate) => !reservedThreads.has(candidate.threadId))
        .slice(0, MAX_BRIEF_CANDIDATES - reserved.length)
    ]
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_BRIEF_CANDIDATES)

    const candidates = selected.map((candidate, id) => {
      const message = this.repos.messages.get(candidate.messageId)
      const topAction = message ? extractActions(message)[0] : undefined
      return {
        ...candidate,
        id,
        ...(topAction
          ? {
              primaryAction: {
                action: topAction.action,
                category: topAction.category,
                defaultLabel: topAction.action.label
              }
            }
          : {})
      }
    })

    return {
      generatedAt: now,
      signature: signatureParts.join('|'),
      candidates,
      recentItems: recentItems.sort((a, b) => b.date - a.date),
      pulse: {
        windowHours,
        newThreads: recentItems.length,
        needsAttention: allCandidates.filter((candidate) => candidate.slot === 'pending').length,
        awaitingReply: allCandidates.filter((candidate) => candidate.slot === 'awaiting').length,
        fyiThreads: allCandidates.filter((candidate) => candidate.slot === 'fyi').length,
        unreadNewsletters
      }
    }
  }
}

function surroundingPhrase(text: string, match: RegExpMatchArray): string {
  const index = match.index ?? 0
  return text
    .slice(Math.max(0, index - 20), Math.min(text.length, index + match[0].length + 30))
    .replace(/\s+/g, ' ')
    .trim()
}
