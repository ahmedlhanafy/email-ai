import { z } from 'zod'
import type { AccountId, MessageId, ThreadId } from '@shared/domain/ids'
import type { Brief, BriefItem, BriefPulse, BriefResult, BriefSlot } from '@shared/domain/brief'
import type { UiAction } from '@shared/domain/ui-dsl'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import type { Logger } from '../core/logger'
import { InboxSnapshotService, type InboxCandidate } from './inbox-snapshot-service'

const HOUR_MS = 3600_000
const SNIPPET_CAP = 200
/** Re-use a freshly-generated brief for this long when the candidate set is unchanged. */
const CACHE_TTL_MS = 5 * 60_000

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
 * A calm editorial projection over the shared deterministic inbox snapshot. The snapshot and its
 * counts are always available locally; one optional Utility-model call writes/ranks the prose. When
 * that call is unavailable or invalid, a grounded extractive brief keeps Companion useful.
 */
export class BriefService {
  private lastBrief: { brief: Brief; generatedAt: number; signature: string } | null = null

  constructor(
    private repos: Repositories,
    private snapshots: InboxSnapshotService,
    private ai: AIService,
    private log: Logger
  ) {}

  async getBrief(opts: {
    accountIds?: AccountId[]
    signal?: AbortSignal
    /** Background invalidations refresh grounded data without spending a synthesis call. */
    localOnly?: boolean
  }): Promise<BriefResult> {
    const snapshot = this.snapshots.getSnapshot({ accountIds: opts.accountIds })
    const { generatedAt: now, candidates, signature, pulse } = snapshot

    // Empty inbox: a calm "all caught up" brief is correct UX and needs no LLM — short-circuit so the
    // model can never fabricate an "overnight volume" lede over zero candidates.
    if (candidates.length === 0) {
      return { aiAvailable: true, brief: this.emptyBrief(this.computeEyebrow(now), now, pulse) }
    }

    if (
      this.lastBrief &&
      this.lastBrief.signature === signature &&
      now - this.lastBrief.generatedAt < CACHE_TTL_MS
    ) {
      return { aiAvailable: true, brief: this.lastBrief.brief }
    }

    const eyebrow = this.computeEyebrow(now)

    if (opts.localOnly) {
      return {
        aiAvailable: true,
        brief: this.assembleFallback(candidates, eyebrow, now, pulse)
      }
    }

    // ---- Stage 2: one cheap, optional Utility-model synthesis call. ----
    let llm: LlmBrief | null
    try {
      llm = await this.generate(candidates, opts.signal)
    } catch (e) {
      if (e instanceof NoChatBackendError) this.log.warn('no Utility model; using grounded brief')
      else this.log.warn('brief generation error; using grounded brief', e)
      llm = null
    }

    const brief = llm
      ? this.assemble(llm, candidates, eyebrow, now, pulse)
      : this.assembleFallback(candidates, eyebrow, now, pulse)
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

  /** A deterministic "all caught up" brief for an empty candidate set (no LLM, no fabrication). */
  private emptyBrief(eyebrow: string, now: number, pulse: BriefPulse): Brief {
    return {
      generatedAt: now,
      eyebrow,
      lede: 'Your inbox is clear — nothing is waiting on you right now.',
      hero: null,
      pending: [],
      awaiting: [],
      fyi: [],
      counts: { total: 0, pending: 0, awaiting: 0, fyi: 0 },
      pulse,
      usedLLM: false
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
   * NoChatBackendError propagates so the caller can select the grounded fallback.
   */
  private async generate(candidates: InboxCandidate[], signal?: AbortSignal): Promise<LlmBrief | null> {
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
      { json: true, temperature: 0, maxTokens: 820, role: 'small', feature: 'brief', signal }
    )

    let raw: unknown
    try {
      raw = JSON.parse(out)
    } catch {
      this.log.warn(`brief Utility model returned non-JSON; using grounded brief. raw=${out}`)
      return null
    }
    const parsed = llmBriefSchema.safeParse(raw)
    if (!parsed.success) {
      this.log.warn(
        `brief Utility model failed validation; using grounded brief. error=${parsed.error.message} raw=${out}`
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
  private assemble(
    llm: LlmBrief,
    candidates: InboxCandidate[],
    eyebrow: string,
    now: number,
    pulse: BriefPulse
  ): Brief {
    const byId = new Map<number, InboxCandidate>(candidates.map((c) => [c.id, c]))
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
      },
      pulse,
      usedLLM: true
    }
  }

  /**
   * Model-free projection used for first paint, offline operation, and malformed model output. It
   * never invents a title, count, deadline, or action: every field comes from the shared snapshot.
   */
  private assembleFallback(
    candidates: InboxCandidate[],
    eyebrow: string,
    now: number,
    pulse: BriefPulse
  ): Brief {
    const build = (candidate: InboxCandidate): BriefItem => ({
      threadId: candidate.threadId,
      messageId: candidate.messageId,
      title: candidate.subject,
      summary: candidate.snippet,
      fromName: candidate.fromName,
      slot: candidate.slot,
      reasonTags: candidate.tags,
      deadline: candidate.deadlinePhrase,
      actionVerb: candidate.slot === 'pending' ? 'Review' : 'Open',
      waitingSince: candidate.waitingSince,
      score: candidate.score,
      ...(candidate.primaryAction ? { actions: [candidate.primaryAction.action] } : {})
    })
    const pending = candidates.filter((candidate) => candidate.slot === 'pending').map(build)
    const awaiting = candidates.filter((candidate) => candidate.slot === 'awaiting').map(build)
    const fyi = candidates.filter((candidate) => candidate.slot === 'fyi').map(build)
    const total = pending.length + awaiting.length + fyi.length
    const lede =
      pulse.needsAttention === 0 && pulse.awaitingReply === 0
        ? `You're caught up. ${pulse.newThreads} inbox thread${pulse.newThreads === 1 ? '' : 's'} changed in the last ${pulse.windowHours} hours.`
        : `${pulse.needsAttention} item${pulse.needsAttention === 1 ? '' : 's'} may need your attention, and ${pulse.awaitingReply} ${pulse.awaitingReply === 1 ? 'thread is' : 'threads are'} waiting on someone else.`

    return {
      generatedAt: now,
      eyebrow,
      lede,
      hero: null,
      pending,
      awaiting,
      fyi,
      counts: { total, pending: pending.length, awaiting: awaiting.length, fyi: fyi.length },
      pulse,
      usedLLM: false
    }
  }
}
