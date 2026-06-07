import { z } from 'zod'
import type { ThreadId } from '@shared/domain/ids'
import type { Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import { NoChatBackendError, type AIService, type ChatMessage } from '../ai/types'
import { stripQuotedAndSignature } from '../ai/text-clean'
import type { Logger } from '../core/logger'

/** Body excerpt fed to the classifier (chars). */
const BODY_CHARS = 1000

/** The model returns a tiny {needsReply, reason} JSON; reason is optional and best-effort. */
const replyNeedSchema = z.object({
  needsReply: z.boolean(),
  reason: z.string().optional()
})

/**
 * On-device cue detector for a clear ASK directed at the user. Deliberately biased toward real,
 * second-person requests (and away from bare words like "please"/"when" that pepper marketing mail) so
 * it can rescue a weak on-device model that misses obvious asks WITHOUT firing on every newsletter.
 */
const REQUEST_VERBS = new RegExp(
  [
    'can you', 'could you', 'would you', 'are you able', 'will you be able',
    'let me know', 'get back to me', 'your thoughts', 'awaiting your', 'need your', 'require your',
    'please (confirm|review|approve|reply|respond|complete|sign|schedule|book|provide|send|advise|fill|let me know)',
    'book a (time|slot|call|meeting)', 'schedule a (time|call|meeting|chat)', 'set up a (time|call|meeting)',
    'reply by', 'respond by', 'confirm by', 'rsvp', 'are you available'
  ].join('|'),
  'i'
)

export interface ReplyNeed {
  needsReply: boolean
  reason: string
}

/**
 * Decides whether the latest message in a thread awaits a written reply from the user — the gate that
 * drives the inline auto-draft feature. Code-gates first (the latest message must be INBOUND, i.e. NOT
 * from one of the account's own aliases/email), then asks the on-device model (Ollama) for a tiny
 * {needsReply,reason} JSON. The verdict is COMBINED with a deterministic on-device heuristic, biased
 * toward TRUE: if EITHER the model or the heuristic says a reply is warranted, we surface a draft (a
 * false positive is just a dismissable card). The model still vetoes obvious one-way bulk mail. This is
 * fully on-device — no cloud call — so a small/weak local model doesn't silently kill the feature. (For
 * sharper judgement, point the 'labeling' route at a larger local model.) On no-backend / parse failure
 * it falls back to the heuristic alone, defaulting to needsReply:false.
 */
export class ReplyNeedService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  async classify(threadId: ThreadId): Promise<ReplyNeed> {
    const messages = this.repos.messages.listByThread(threadId)
    if (messages.length === 0) return { needsReply: false, reason: 'no messages' }

    const last = messages[messages.length - 1]

    // Code gate: the latest message must be INBOUND. If it's from one of the account's own addresses
    // (primary email or a send-as alias), the user already replied — nothing to draft.
    const mine = this.myAddresses(last)
    const fromEmail = last.from.email.toLowerCase()
    if (mine.has(fromEmail)) return { needsReply: false, reason: 'latest message is mine' }

    const body = stripQuotedAndSignature(last.bodyText).slice(0, BODY_CHARS)
    // Compute the on-device heuristic up-front so it can rescue a weak model's false negative below.
    const h = this.heuristic(last, body)

    try {
      const out = await this.ai.chat(
        [
          {
            role: 'system',
            content:
              'You are a triage classifier for an email assistant. Decide whether the latest message ' +
              'warrants the user writing a reply OR taking a follow-up action.\n' +
              'Respond ONLY with compact JSON, no markdown, no preamble: ' +
              '{"needsReply": true|false, "reason": "<a few words>"}.\n\n' +
              'needsReply = TRUE when the message expects something from the user — e.g. a direct ' +
              'question; a request to do/confirm/review/approve something; an invitation or a request ' +
              'to schedule/book/meet; a deadline or call to action; anything awaiting the user’s ' +
              'input, decision, or acknowledgement; or a personal message a person would normally answer.\n' +
              'needsReply = FALSE only for one-way mail with no ask: newsletters, marketing/promotions, ' +
              'automated notifications, receipts/order confirmations, shipping updates, and pure FYIs.\n\n' +
              'When uncertain, prefer TRUE — the user can dismiss an unwanted draft.\n\n' +
              'Examples:\n' +
              '- "Please use the link below to book a time for your interview" → {"needsReply": true, "reason": "scheduling request"}\n' +
              '- "Can you review the attached doc by Friday?" → {"needsReply": true, "reason": "request"}\n' +
              '- "Your receipt from Amazon" → {"needsReply": false, "reason": "receipt"}\n' +
              '- "This week in Tech — Newsletter" → {"needsReply": false, "reason": "newsletter"}'
          },
          {
            role: 'user',
            content: `From: ${last.from.name ?? ''} <${last.from.email}>\nSubject: ${last.subject}\n\n${body}`
          }
        ] satisfies ChatMessage[],
        // Tiny deterministic on-device JSON gate, routed through the 'small' role (Ollama by default).
        // Kept cheap by design; the verdict is combined with the heuristic below to offset a weak model.
        { json: true, temperature: 0, maxTokens: 64, role: 'small' }
      )
      const parsed = replyNeedSchema.safeParse(JSON.parse(out))
      if (parsed.success) {
        // Bias toward TRUE: trust a model "yes"; on a model "no", let the on-device heuristic override
        // when it sees a clear ask (small models routinely miss scheduling/"can you…" requests). The
        // model still filters obvious one-way bulk mail (it said no AND the heuristic found no ask).
        if (parsed.data.needsReply) {
          return { needsReply: true, reason: parsed.data.reason ?? 'reply expected' }
        }
        if (h.needsReply) return h
        return { needsReply: false, reason: parsed.data.reason ?? 'no reply needed' }
      }
      this.log.warn(`reply-need classify failed validation; using heuristic. raw=${out}`)
    } catch (e) {
      // Transient backend outage or non-JSON output: fall back to the heuristic for THIS thread.
      if (!(e instanceof NoChatBackendError)) this.log.warn('reply-need classify error; using heuristic', e)
    }

    return h
  }

  /** Lowercased set of every address that counts as "me" for the message's account (email + aliases). */
  private myAddresses(last: Message): Set<string> {
    const account = this.repos.accounts.get(last.accountId)
    const out = new Set<string>()
    if (!account) return out
    out.add(account.email.toLowerCase())
    for (const a of account.aliases) out.add(a.toLowerCase())
    return out
  }

  /** Offline fallback: needs a reply if the body asks a question or matches a request cue (subject/body). */
  private heuristic(last: Message, body: string): ReplyNeed {
    const haystack = `${last.subject}\n${body}`
    if (body.includes('?')) return { needsReply: true, reason: 'contains a question' }
    if (REQUEST_VERBS.test(haystack)) return { needsReply: true, reason: 'contains a request' }
    return { needsReply: false, reason: 'could not classify' }
  }
}
