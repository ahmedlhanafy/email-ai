import { z } from 'zod'
import type { ThreadId } from '@shared/domain/ids'
import { selfAddressSet, type Message } from '@shared/domain/model'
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
 * On-device cue detector for a clear WRITTEN RESPONSE directed at the user. Deliberately excludes
 * verbs such as complete/sign/book: those may make a message actionable, but the action happens in a
 * site or app and should not trigger an email draft by itself.
 */
/** Unambiguous requests to answer by email; these override even a transactional-looking subject. */
const STRONG_REPLY_CUES = new RegExp(
  [
    'let me know', 'get back to me', 'awaiting your (reply|response)',
    'please (reply|respond|let me know)', 'reply by', 'respond by'
  ].join('|'),
  'i'
)

/** Response cues that can also occur in automated survey/footer copy. */
const RESPONSE_REQUEST_CUES = new RegExp(
  [
    'your thoughts', 'your feedback',
    'awaiting your (input|answer|decision|feedback)',
    'need your (input|answer|decision|feedback)', 'require your (input|answer|decision|feedback)',
    'please (tell me|share|send|provide|advise)', 'confirm by', 'rsvp', 'are you available'
  ].join('|'),
  'i'
)

/** Direct requests still imply a response unless a more-specific external-action cue matches first. */
const DIRECT_REQUEST_CUES = /can you|could you|would you|are you able|will you be able/i

/** High-confidence one-way transaction/status notices where an acknowledgement reply is useless. */
const TRANSACTIONAL_FYI_CUES = new RegExp(
  [
    '(advance )?refund (was |has been )?(issued|processed|completed)',
    'refund (confirmation|subtotal|method)',
    '(your |payment )?receipt( for| from|$)',
    '(order|payment|shipping|delivery) confirmation',
    'mail delivery notification',
    'your mail (was |has been )?delivered',
    'informed delivery (daily )?(digest|notification)',
    'your order (was |has been )?(confirmed|shipped|delivered|cancelled|canceled)',
    '(package|shipment) (was |has been )?(shipped|delivered)',
    'payment (was |has been )?(received|processed)',
    'invoice (was |has been )?paid',
    'subscription (was |has been )?(renewed|cancelled|canceled)'
  ].join('|'),
  'i'
)

/**
 * Calls to action that are normally completed outside an email conversation. This is both an offline
 * fallback and a narrow safety override for small models, which commonly equate "important/actionable"
 * with "needs a reply". An explicit reply cue still wins (for example, "check this and let me know").
 */
const EXTERNAL_ACTION_CUES = new RegExp(
  [
    '(click|tap|follow|use) (the )?(link|button)',
    '(check|review) (your )?(account|security) activity',
    'secure your account',
    '(reset|change) (your )?password',
    '(sign|log) in( to)?',
    '(complete|fill out|submit) (the )?(form|survey|questionnaire|application)',
    '(book|schedule|choose|select) (a |your )?(time|slot|appointment)',
    '(pay|view) (your )?(bill|invoice)',
    '(download|install|update) (the |your )?(app|software)'
  ].join('|'),
  'i'
)

export interface ReplyNeed {
  needsReply: boolean
  reason: string
}

interface HeuristicReplyNeed extends ReplyNeed {
  /** A high-confidence one-way notice/action that should bypass an uncertain model verdict. */
  definitiveNoReply: boolean
}

/**
 * Decides whether the latest message in a thread awaits a written reply from the user — the gate that
 * drives the inline auto-draft feature. Code-gates first (the latest message must be INBOUND, i.e. NOT
 * from one of the account's own aliases/email), then asks the configured Small-role model for a tiny
 * {needsReply,reason} JSON. The verdict is combined with a deterministic on-device heuristic: explicit
 * response cues can rescue a weak model's false negative, while clear external-action-only mail prevents
 * a false-positive draft. On no-backend / parse failure it falls back to the heuristic alone, defaulting
 * to needsReply:false.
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
    const account = this.repos.accounts.get(last.accountId)
    const mine = account ? selfAddressSet([account]) : new Set<string>()
    const fromEmail = last.from.email.toLowerCase()
    if (mine.has(fromEmail)) return { needsReply: false, reason: 'latest message is mine' }

    const body = stripQuotedAndSignature(last.bodyText).slice(0, BODY_CHARS)
    // Compute the on-device heuristic up-front so it can correct common weak-model mistakes below.
    const h = this.heuristic(last, body)
    // Obvious transactional FYIs and actions completed elsewhere do not benefit from a model call.
    // Returning here also prevents a weak model from generating acknowledgement drafts for receipts.
    if (h.definitiveNoReply) return this.publicResult(h)

    try {
      const out = await this.ai.chat(
        [
          {
            role: 'system',
            content:
              'You are a triage classifier for an email assistant. Decide whether the latest message ' +
              'warrants the user writing and sending an EMAIL REPLY.\n' +
              'Respond ONLY with compact JSON, no markdown, no preamble: ' +
              '{"needsReply": true|false, "reason": "<a few words>"}.\n\n' +
              'needsReply = TRUE only when a written response is reasonably expected or useful — e.g. ' +
              'a direct question, a request for the user’s written input/decision/confirmation, or a ' +
              'personal message a person would normally answer.\n' +
              'needsReply = FALSE when the message is actionable but the action happens outside email, ' +
              'such as clicking a link/button, checking or securing an account, resetting a password, ' +
              'paying a bill, signing or completing a form, approving something in an app, or booking ' +
              'a calendar slot. Also use FALSE for newsletters, promotions, automated alerts, receipts, ' +
              'order/shipping updates, and pure FYIs. Actionable does NOT mean reply-needed.\n\n' +
              'Judge whether an email reply itself helps complete the request. When uncertain, prefer ' +
              'FALSE so the assistant does not create a useless draft.\n\n' +
              'Examples:\n' +
              '- "Please use the link below to book a time for your interview" → {"needsReply": false, "reason": "book via link"}\n' +
              '- "Can you review the attached doc by Friday?" → {"needsReply": true, "reason": "request"}\n' +
              '- "Check your account activity and secure your account" → {"needsReply": false, "reason": "account action"}\n' +
              '- "Your refund was issued and will be credited by July 31" → {"needsReply": false, "reason": "refund notice"}\n' +
              '- "Your mail was delivered today — view dashboard" → {"needsReply": false, "reason": "delivery notice"}\n' +
              '- "Your receipt from Amazon" → {"needsReply": false, "reason": "receipt"}\n' +
              '- "This week in Tech — Newsletter" → {"needsReply": false, "reason": "newsletter"}'
          },
          {
            role: 'user',
            content: `From: ${last.from.name ?? ''} <${last.from.email}>\nSubject: ${last.subject}\n\n${body}`
          }
        ] satisfies ChatMessage[],
        // Tiny deterministic JSON gate routed through the independently configurable Small role.
        // Kept cheap by design; the verdict is combined with the local heuristic below.
        { json: true, temperature: 0, maxTokens: 64, role: 'small', feature: 'replyNeed' }
      )
      const parsed = replyNeedSchema.safeParse(JSON.parse(out))
      if (parsed.success) {
        if (parsed.data.needsReply) {
          return { needsReply: true, reason: parsed.data.reason ?? 'reply expected' }
        }
        if (h.needsReply) return this.publicResult(h)
        return { needsReply: false, reason: parsed.data.reason ?? 'no reply needed' }
      }
      this.log.warn(`reply-need classify failed validation; using heuristic. raw=${out}`)
    } catch (e) {
      // Transient backend outage or non-JSON output: fall back to the heuristic for THIS thread.
      if (!(e instanceof NoChatBackendError)) this.log.warn('reply-need classify error; using heuristic', e)
    }

    return this.publicResult(h)
  }

  /** Offline fallback that distinguishes an email response from an action completed elsewhere. */
  private heuristic(last: Message, body: string): HeuristicReplyNeed {
    const haystack = `${last.subject}\n${body}`
    if (STRONG_REPLY_CUES.test(haystack)) {
      return { needsReply: true, reason: 'asks for a response', definitiveNoReply: false }
    }
    if (TRANSACTIONAL_FYI_CUES.test(haystack)) {
      return { needsReply: false, reason: 'transactional notification', definitiveNoReply: true }
    }
    if (RESPONSE_REQUEST_CUES.test(haystack)) {
      return { needsReply: true, reason: 'asks for a response', definitiveNoReply: false }
    }
    if (EXTERNAL_ACTION_CUES.test(haystack)) {
      return { needsReply: false, reason: 'action outside email', definitiveNoReply: true }
    }
    if (body.includes('?')) {
      return { needsReply: true, reason: 'contains a question', definitiveNoReply: false }
    }
    if (DIRECT_REQUEST_CUES.test(haystack)) {
      return { needsReply: true, reason: 'contains a request', definitiveNoReply: false }
    }
    return { needsReply: false, reason: 'could not classify', definitiveNoReply: false }
  }

  /** Keep the private heuristic marker out of the typed IPC response. */
  private publicResult(result: HeuristicReplyNeed): ReplyNeed {
    return { needsReply: result.needsReply, reason: result.reason }
  }
}
