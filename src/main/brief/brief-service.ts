import { z } from 'zod'
import type { AccountId, MessageId, ThreadId } from '@shared/domain/ids'
import type { Brief, BriefItem, BriefResult, BriefSlot } from '@shared/domain/brief'
import { selfAddressSet, type Message } from '@shared/domain/model'
import type { UiAction } from '@shared/domain/ui-dsl'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import type { Logger } from '../core/logger'
import { extractActions } from '../extract/action-extractor'

/** AI categories that route a thread to the low-priority FYI bucket rather than "owes a reply". */
const FYI_CATEGORIES = new Set(['Newsletter', 'Social', 'FYI', 'Receipt'])
/** Known AI category names — used to pull the right thread label out of the (mixed-source) set. */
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

/** How many top-scored candidates we hand the LLM (bounds the prompt). */
const TOP_K = 18
const SNIPPET_CAP = 200
/** Re-use a freshly-generated brief for this long when the candidate set is unchanged. */
const CACHE_TTL_MS = 5 * 60_000

/** Cues in inbound body/snippet that signal a real deadline / urgency. */
const DEADLINE_RE = /\b(by|before|due|deadline|EOD|end of day|tomorrow|today|asap|urgent|blocking|sign-?off|respond by)\b/i
/** Subject/snippet escalators that bump the deterministic score. */
const ESCALATION_RE = /(blocking|blocked|sign-?off|urgent|asap)/i
/**
 * Automated account/security housekeeping — verify-a-sign-in, security alerts, password resets, OTP
 * codes. These are no-reply notices the user will glance at but never owes a reply to, so they must
 * never read as "pending on you" or anchor the hero, no matter how breathless the copy ("secure the
 * account NOW"). They drop to FYI: still visible, never the top of the brief. Genuine human messages
 * with real stakes (a recruiter, a leader, a customer waiting on a reply) own the hero instead.
 */
const ACCOUNT_NOTICE_RE =
  /\b(verify (your |the )?(account|identity|email|sign-?in|device|it was you)|verification code|new (sign-?in|device sign|log-?in)|we noticed a new (sign-?in|device|log-?in)|signed in (from|on a)|security alert|suspicious (sign-?in|activity|log-?in)|unusual (sign-?in|activity|log-?in)|confirm (your |it was )?(you|email|account|identity)|password (reset|change|was changed)|reset your password|two-?factor|one-?time (code|password|passcode)|\bOTP\b|was this you)\b/i

/** One deterministic Stage-1 candidate: the real thread/message anchors plus extracted signals. */
interface Candidate {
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
  /** Top grounded CTA extracted from the anchor message (if any) — a real, body-sourced 'link'/'calendar' action. */
  primaryAction?: { action: UiAction; category: string; defaultLabel: string }
}

const briefItemSchema = z.object({
  id: z.number(),
  title: z.string().optional(),
  summary: z.string().optional(),
  actionVerb: z.string().optional(),
  reasons: z.array(z.string()).optional(),
  deadline: z.string().nullable().optional(),
  // Optional re-label of an EXISTING extracted CTA (the model may not invent one); ignored without a cta hint.
  actionLabel: z.string().optional()
})

const llmBriefSchema = z.object({
  lede: z.string().min(1),
  hero: z.number().nullable(),
  heroTitle: z.string().optional(),
  heroSummary: z.string().optional(),
  heroDeadline: z.string().nullable().optional(),
  heroActionVerb: z.string().optional(),
  heroReasons: z.array(z.string()).optional(),
  heroActionLabel: z.string().optional(),
  pending: z.array(briefItemSchema),
  awaiting: z.array(briefItemSchema),
  fyi: z.array(z.object({ id: z.number(), title: z.string().optional() }))
})

type LlmBrief = z.infer<typeof llmBriefSchema>

/**
 * "Briefing mode" — a calm, editorial "morning brief" over the inbox. A fully-offline Stage 1
 * deterministically retrieves + scores candidate threads and slots them (awaiting / pending / fyi);
 * Stage 2 makes ONE zod-validated LLM call to rank, write the lede, and annotate the kept candidates.
 * Every returned item is grounded back to a real Stage-1 candidate (hallucinated ids are dropped), and
 * the whole brief is suppressed (aiAvailable:false) when no chat backend is reachable or the LLM output
 * is unusable — we never fabricate a brief.
 */
export class BriefService {
  private lastBrief: { brief: Brief; generatedAt: number; signature: string } | null = null

  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  async getBrief(opts: { accountIds?: AccountId[] }): Promise<BriefResult> {
    const now = Date.now()

    // ---- Stage 1: deterministic candidate generation + feature extraction (offline) ----
    const candidates = this.buildCandidates(opts.accountIds, now)

    // Empty inbox: a calm "all caught up" brief is correct UX and needs no LLM — short-circuit so the
    // model can never fabricate an "overnight volume" lede over zero candidates.
    if (candidates.length === 0) {
      return { aiAvailable: true, brief: this.emptyBrief(this.computeEyebrow(now), now) }
    }

    const signature = candidates
      .map((c) => `${c.threadId}:${c.waitingSince}:${c.unread ? 1 : 0}`)
      .join('|')

    if (
      this.lastBrief &&
      this.lastBrief.signature === signature &&
      now - this.lastBrief.generatedAt < CACHE_TTL_MS
    ) {
      return { aiAvailable: true, brief: this.lastBrief.brief }
    }

    const eyebrow = this.computeEyebrow(now)

    // ---- Stage 2: LLM rank + generate (required — no extractive fallback) ----
    let llm: LlmBrief | null
    try {
      llm = await this.generate(candidates)
    } catch (e) {
      if (e instanceof NoChatBackendError) this.log.warn('no chat backend; suppressing brief')
      else this.log.warn('brief generation error; suppressing brief', e)
      return { aiAvailable: false }
    }
    if (!llm) return { aiAvailable: false }

    const brief = this.assemble(llm, candidates, eyebrow, now)
    this.lastBrief = { brief, generatedAt: now, signature }
    return { aiAvailable: true, brief }
  }

  /**
   * Dismiss a brief item: persist it keyed by threadId + the item's (last) messageId so the thread is
   * suppressed until a NEWER message arrives (which changes the last id and makes the dismissal stale).
   */
  dismiss(threadId: ThreadId, messageId: MessageId): void {
    this.repos.briefDismissals.dismiss(threadId, messageId)
    this.lastBrief = null // invalidate the cache so the next get regenerates without the dismissed item
  }

  /** Undo a dismissal so the thread can resurface in the next brief. */
  undismiss(threadId: ThreadId): void {
    this.repos.briefDismissals.undismiss(threadId)
    this.lastBrief = null // invalidate the cache so the next get regenerates with the thread back
  }

  /** Stage 1: retrieve inbox threads, extract signals, slot, score, and keep the top K. */
  private buildCandidates(accountIds: AccountId[] | undefined, now: number): Candidate[] {
    const threads = this.repos.threads.list({ accountIds, folder: 'inbox', limit: 150 })
    const selfSet = selfAddressSet(this.repos.accounts.list())
    // User-dismissed threads, keyed `${threadId}:${messageId}` against the thread's LAST message id.
    // A dismissal goes stale the moment a newer message lands (the last id changes), so the thread
    // naturally resurfaces — we only suppress while the anchor still matches.
    const dismissed = this.repos.briefDismissals.dismissedKeys()

    const scored: Candidate[] = []
    for (const t of threads) {
      const msgs = this.repos.messages
        .listByThread(t.id)
        .slice()
        .sort((a, b) => a.date - b.date)
      if (msgs.length === 0) continue

      const last = msgs[msgs.length - 1]
      if (dismissed.has(`${t.id}:${last.id}`)) continue // user-dismissed; suppress until a newer message
      const isSelf = (m: Message): boolean => selfSet.has(m.from.email.toLowerCase())
      const lastIsInbound = !isSelf(last)
      const lastInbound = [...msgs].reverse().find((m) => !isSelf(m)) ?? null
      const lastOutbound = [...msgs].reverse().find((m) => isSelf(m)) ?? null
      const hasPriorInbound = msgs.slice(0, -1).some((m) => !isSelf(m))
      const ageMs = now - last.date
      const unread = t.unreadCount > 0

      const aiCategory =
        t.labels.find((l) => l.source !== 'manual' && AI_CATEGORIES.has(l.name))?.name ?? null

      // Directly addressed: self appears in the last message's To (vs cc-only / bcc fan-out).
      const directlyAddressed = last.to.some((a) => selfSet.has(a.email.toLowerCase()))

      // Deadline cue from the most recent inbound message's text.
      const inboundText = lastInbound?.bodyText || lastInbound?.snippet || ''
      const deadlineMatch = inboundText.match(DEADLINE_RE)
      const deadlineCue = !!deadlineMatch
      const deadlinePhrase = deadlineMatch ? this.surroundingPhrase(inboundText, deadlineMatch) : null

      // Automated account/security notice: classified on the actual subject+body, not the sender, since
      // these mails routinely spoof a human "from". You can't reply to a sign-in alert, so it is never a
      // conversation that owes you a reply — it's housekeeping you'll verify on your own time.
      const accountNotice = lastIsInbound && ACCOUNT_NOTICE_RE.test(`${last.subject} ${inboundText}`)

      // ---- slot ----
      let slot: BriefSlot
      if (!lastIsInbound && hasPriorInbound && ageMs > DAY_MS) {
        slot = 'awaiting'
      } else if (accountNotice) {
        // Force account/security notices to FYI regardless of how the labeler tagged them — a "verify
        // your sign-in" must never sit under "pending on you" as if a person were waiting.
        slot = 'fyi'
      } else if (lastIsInbound && (!aiCategory || !FYI_CATEGORIES.has(aiCategory))) {
        slot = 'pending'
      } else if (aiCategory && FYI_CATEGORIES.has(aiCategory)) {
        slot = 'fyi'
      } else {
        continue
      }

      // ---- score (deterministic, transparent) ----
      const categoryBase =
        aiCategory === 'Action needed'
          ? 50
          : aiCategory === 'Awaiting reply'
            ? 20
            : aiCategory === 'Meeting'
              ? 15
              : 0
      const ageDays = ageMs / DAY_MS
      const escalates = ESCALATION_RE.test(`${last.subject} ${t.snippet}`)
      const score =
        categoryBase +
        (lastIsInbound ? 40 : 0) +
        (unread ? 15 : 0) +
        (deadlineCue ? 35 : 0) +
        (directlyAddressed ? 20 : 0) +
        Math.min(ageDays * 5, 30) +
        (escalates ? 25 : 0) +
        // Sink account/security notices well below any genuine human thread — the "now"/"urgent" copy in
        // these mails otherwise lights up the deadline/escalation boosts and floats them to the top.
        (accountNotice ? -120 : 0)

      // ---- waitingSince anchor ----
      const waitingSince =
        slot === 'pending'
          ? (lastInbound?.date ?? last.date)
          : slot === 'awaiting'
            ? (lastOutbound?.date ?? last.date)
            : last.date

      // ---- human-readable reason tags ----
      const tags: string[] = []
      if (accountNotice) tags.push('Account notice')
      else if (lastIsInbound) tags.push('Needs reply')
      if (slot === 'awaiting') tags.push('Waiting on them')
      if (deadlineCue) tags.push('Has a deadline')
      if (directlyAddressed) tags.push('Addressed to you')
      if (unread) tags.push('Unread')
      if (escalates && !accountNotice) tags.push('Flagged urgent')
      // Skip the AI category tag on account notices: a sign-in alert the labeler tagged "Action needed"
      // would otherwise contradict the "Account notice / FYI" framing we just gave it.
      if (aiCategory && !accountNotice) tags.push(aiCategory)

      const fromAddr = (lastIsInbound ? lastInbound?.from : last.from) ?? last.from
      scored.push({
        id: 0,
        threadId: t.id,
        messageId: last.id,
        fromName: fromAddr.name || fromAddr.email,
        subject: last.subject || t.subject,
        snippet: (t.snippet || last.snippet || '').slice(0, SNIPPET_CAP),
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

    scored.sort((a, b) => b.score - a.score)
    const kept = scored.slice(0, TOP_K)
    kept.forEach((c, i) => {
      c.id = i
      // Lift the single top grounded CTA off the anchor message (url already body-sourced => grounded).
      const msg = this.repos.messages.get(c.messageId)
      const top = msg ? extractActions(msg)[0] : undefined
      if (top) c.primaryAction = { action: top.action, category: top.category, defaultLabel: top.action.label }
    })
    return kept
  }

  /** A short window of text around a regex match, for a readable deadline phrase. */
  private surroundingPhrase(text: string, match: RegExpMatchArray): string {
    const idx = match.index ?? 0
    const start = Math.max(0, idx - 20)
    const end = Math.min(text.length, idx + match[0].length + 30)
    return text
      .slice(start, end)
      .replace(/\s+/g, ' ')
      .trim()
  }

  /** A deterministic "all caught up" brief for an empty candidate set (no LLM, no fabrication). */
  private emptyBrief(eyebrow: string, now: number): Brief {
    return {
      generatedAt: now,
      eyebrow,
      lede: 'Your inbox is clear — nothing is waiting on you right now.',
      hero: null,
      pending: [],
      awaiting: [],
      fyi: [],
      counts: { total: 0, pending: 0, awaiting: 0, fyi: 0 }
    }
  }

  /** Time-of-day eyebrow from the current local time, e.g. 'Friday Morning'. */
  private computeEyebrow(now: number): string {
    const d = new Date(now)
    const weekday = d.toLocaleDateString(undefined, { weekday: 'long' })
    const hour = d.getHours()
    const part = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening'
    return `${weekday} ${part}`
  }

  /**
   * Stage 2: one JSON-mode LLM call that ranks the kept candidates, writes the editorial lede, and
   * annotates each item. Returns the zod-validated payload, or null when JSON.parse / validation fails.
   * Throws NoChatBackendError up to the caller (so it can suppress the brief).
   */
  private async generate(candidates: Candidate[]): Promise<LlmBrief | null> {
    const context = candidates.map((c) => ({
      id: c.id,
      from: c.fromName,
      subject: c.subject,
      snippet: c.snippet.slice(0, SNIPPET_CAP),
      slot: c.slot,
      category: c.aiCategory,
      tags: c.tags,
      ageHours: Math.round(c.ageMs / HOUR_MS),
      deadline: c.deadlinePhrase ?? null,
      unread: c.unread,
      // Optional grounded-CTA hint: the model may RElabel it (actionLabel) but must not invent one.
      ...(c.primaryAction
        ? { cta: { category: c.primaryAction.category, defaultLabel: c.primaryAction.defaultLabel } }
        : {})
    }))

    // True, deterministic counts so the editorial lede can't invent volume/figures (the one part of
    // the brief with no per-item candidate to ground against).
    const counts = {
      pending: candidates.filter((c) => c.slot === 'pending').length,
      awaiting: candidates.filter((c) => c.slot === 'awaiting').length,
      fyi: candidates.filter((c) => c.slot === 'fyi').length
    }

    const out = await this.ai.chat(
      [
        {
          role: 'system',
          content:
            'You write a concise, calm, concrete "morning brief" over the user\'s inbox. You are given ' +
            'a list of inbox candidates, each with a numeric id and signals (sender, subject, snippet, ' +
            'slot, category, tags, ageHours, deadline, unread, and an optional cta hint).\n\n' +
            'Respond ONLY with JSON, no markdown, no preamble, exactly this shape:\n' +
            '{"lede":"<2-3 sentence editorial lede>","hero":<id|null>,"heroTitle":"...","heroSummary":"...",' +
            '"heroDeadline":"...|null","heroActionVerb":"...","heroReasons":["..."],"heroActionLabel":"...",' +
            '"pending":[{"id":<id>,"title":"...","summary":"...","actionVerb":"...","reasons":["..."],"deadline":"...|null","actionLabel":"..."}],' +
            '"awaiting":[{"id":<id>,"title":"...","summary":"...","reasons":["..."]}],' +
            '"fyi":[{"id":<id>,"title":"..."}]}\n\n' +
            'RULES:\n' +
            '- ONLY use ids from the provided candidates. NEVER invent ids, people, topics, or facts.\n' +
            '- Use each id AT MOST ONCE across hero/pending/awaiting/fyi.\n' +
            "- Put each item where its candidate's slot says. The hero may be PROMOTED from a 'pending' candidate; set hero to null when nothing is urgent.\n" +
            '- The hero is reserved for a genuine human message with real stakes — a person waiting on the user, a recruiter/leader/customer/business thread, a real human-set deadline. NEVER make an automated account or security notice (verify-a-sign-in, password reset, OTP code, "secure your account"), a receipt, or a newsletter the hero — those are FYI no matter how urgent the copy sounds. Prefer hero:null over promoting one of them.\n' +
            '- The lede opens with the volume, then names who is waiting on the user / what is urgent — editorial and specific, e.g. "Ten messages overnight. Two people are waiting on you, including Priya\'s roadmap sign-off due Thursday. Nothing else is on fire."\n' +
            '- Titles are short and action-oriented. Summaries are one concrete line. Never use bare counts like "multiple items".\n' +
            '- The ONLY numbers you may state in the lede are the true counts given below. Do not invent or estimate any other figure (no "overnight", no made-up totals).\n' +
            '- actionLabel (and heroActionLabel): ONLY when a candidate has a cta hint, you MAY set a short, specific, human button label that RElabels that existing action — e.g. "Check in to UA118", "Apply to the PM role", "Pay the $42 invoice". Keep it under ~24 chars, imperative. NEVER invent a url or a cta; if a candidate has no cta hint, OMIT actionLabel entirely.'
        },
        {
          role: 'user',
          content:
            `True counts (use ONLY these in the lede): ${counts.pending} pending on you, ` +
            `${counts.awaiting} awaiting others, ${counts.fyi} FYI, ${context.length} total candidates.\n\n` +
            `Inbox candidates (${context.length}):\n\n${JSON.stringify(context)}`
        }
      ],
      { json: true, temperature: 0, maxTokens: 820, role: 'agent', feature: 'brief' }
    )

    let raw: unknown
    try {
      raw = JSON.parse(out)
    } catch {
      this.log.warn(`brief LLM returned non-JSON; suppressing brief. raw=${out}`)
      return null
    }
    const parsed = llmBriefSchema.safeParse(raw)
    if (!parsed.success) {
      this.log.warn(
        `brief LLM failed validation; suppressing brief. error=${parsed.error.message} raw=${out}`
      )
      return null
    }
    return parsed.data
  }

  /**
   * Ground the LLM payload back to Stage-1 candidates: drop any id that isn't a real candidate, dedupe
   * across slots (highest priority wins: hero > pending > awaiting > fyi), and merge the LLM's prose
   * with the deterministic anchors (threadId/messageId/fromName/waitingSince/score/slot). Missing prose
   * falls back to the subject + a slot-appropriate action verb.
   */
  private assemble(llm: LlmBrief, candidates: Candidate[], eyebrow: string, now: number): Brief {
    const byId = new Map<number, Candidate>(candidates.map((c) => [c.id, c]))
    const used = new Set<number>()

    const verbFor = (slot: BriefSlot): string => (slot === 'pending' ? 'Reply' : 'Open')

    const build = (
      id: number,
      slot: BriefSlot,
      llmItem?: z.infer<typeof briefItemSchema> & {
        title?: string
        summary?: string
        deadline?: string | null
        actionVerb?: string
        reasons?: string[]
        actionLabel?: string
      }
    ): BriefItem | null => {
      const c = byId.get(id)
      if (!c) return null // anti-hallucination: id not in candidate map
      if (used.has(id)) return null // dedupe across slots
      // The hero is a genuine human message with real stakes. An FYI candidate — an automated account
      // notice, a newsletter, a receipt — is never hero material, even if the model nominates one.
      if (slot === 'hero' && c.slot === 'fyi') return null
      // Re-ground direction: Stage-1's deterministic slot is authoritative for non-hero items, so the
      // model can't flip an 'awaiting' (you're waiting on them) into 'pending' (you owe a reply) — that
      // inversion would render an awaiting thread under "Also pending on you" with a "Reply" verb. Hero
      // is exempt (it's an intentional promotion of a pending/action candidate).
      if (slot !== 'hero' && c.slot !== slot) return null
      used.add(id)
      // Grounded CTA: attach the real extracted action (url stays body-sourced), relabeled by the LLM
      // when it returned a non-empty actionLabel for this item, else the deterministic default label.
      const actions: UiAction[] | undefined = c.primaryAction
        ? [{ ...c.primaryAction.action, label: llmItem?.actionLabel?.trim() || c.primaryAction.defaultLabel }]
        : undefined
      return {
        threadId: c.threadId,
        messageId: c.messageId,
        title: llmItem?.title?.trim() || c.subject,
        summary: llmItem?.summary?.trim() ?? '',
        fromName: c.fromName,
        slot,
        reasonTags: llmItem?.reasons && llmItem.reasons.length > 0 ? llmItem.reasons : c.tags,
        deadline: llmItem?.deadline ?? c.deadlinePhrase,
        actionVerb: llmItem?.actionVerb?.trim() || verbFor(slot),
        waitingSince: c.waitingSince,
        score: c.score,
        actions
      }
    }

    // Hero first so it claims its id before the pending/awaiting/fyi passes.
    let hero: BriefItem | null = null
    if (llm.hero != null) {
      hero = build(llm.hero, 'hero', {
        id: llm.hero,
        title: llm.heroTitle,
        summary: llm.heroSummary,
        deadline: llm.heroDeadline ?? null,
        actionVerb: llm.heroActionVerb,
        reasons: llm.heroReasons,
        actionLabel: llm.heroActionLabel
      })
    }

    const pending: BriefItem[] = []
    for (const it of llm.pending) {
      const item = build(it.id, 'pending', it)
      if (item) pending.push(item)
    }
    const awaiting: BriefItem[] = []
    for (const it of llm.awaiting) {
      const item = build(it.id, 'awaiting', it)
      if (item) awaiting.push(item)
    }
    const fyi: BriefItem[] = []
    for (const it of llm.fyi) {
      const item = build(it.id, 'fyi', it)
      if (item) fyi.push(item)
    }

    return {
      generatedAt: now,
      eyebrow,
      lede: llm.lede,
      hero,
      pending,
      awaiting,
      fyi,
      counts: {
        total: (hero ? 1 : 0) + pending.length + awaiting.length + fyi.length,
        pending: pending.length,
        awaiting: awaiting.length,
        fyi: fyi.length
      }
    }
  }
}
