import { z } from 'zod'
import type { LabelId, MessageId } from '@shared/domain/ids'
import type { ChangeSet } from '@shared/domain/events'
import { type AiLabelDef, type Message, OTHER_AI_LABEL_NAME } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import { stripQuotedAndSignature } from '../ai/text-clean'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'
import { heuristicLabel } from './heuristics'

const BATCH = 8

// Up to this many existing messages are re-enqueued by a manual "Re-label inbox" sweep.
const RECLASSIFY_LIMIT = 5000

// The model is only required to return the chosen label name + a confidence; we validate the name
// against the live taxonomy ourselves (membership check) since the set is dynamic.
const rawLabelSchema = z.object({
  label: z.string(),
  confidence: z.number().min(0).max(1).optional()
})

/** A resolved classification: the concrete label to assign plus its confidence. */
interface Classification {
  labelId: LabelId
  name: string
  confidence: number
}

export interface LabelerOptions {
  /** allow LLM classification via Ollama; falls back to heuristics on any failure */
  useLLM?: boolean
  /**
   * Live cutoff (epoch ms): mail with `date < sinceMs()` is skipped — historical mail older than the
   * configured labeling window doesn't burn LLM time or fill the inbox with auto-categories. Absent
   * → no cutoff (label every message).
   */
  sinceMs?: () => number
}

/**
 * Classifies every incoming message into the AI taxonomy. LLM-first (Ollama, JSON output, zod-
 * validated) with a deterministic heuristic fallback that always works offline. Manual labels win
 * over AI (handled at the message_labels source level).
 */
export class Labeler {
  // Two-tier queue so a large startup backlog never starves freshly-arrived mail. `live` holds
  // real-time (incremental-sync) messages and is always drained first; `bulk` holds the backfill /
  // reclassify catch-up. Without this split, new mail enqueued behind a 2000-message LLM backlog
  // wouldn't get a label until the whole backlog cleared (many minutes) — i.e. "new mail isn't labeled".
  private live: MessageId[] = []
  private bulk: MessageId[] = []
  private running = false
  private useLLM: boolean
  private sinceMs?: () => number

  constructor(
    private repos: Repositories,
    private ai: AIService,
    private bus: EventBus,
    private log: Logger,
    opts?: LabelerOptions
  ) {
    this.useLLM = opts?.useLLM ?? true
    this.sinceMs = opts?.sinceMs
  }

  onChangeSet(cs: ChangeSet): void {
    // Real-time batches go to the priority lane; bulk backfill pages share the backlog lane so they
    // never jump ahead of live mail (the catch-all backfillUnlabeled() still labels any stragglers).
    const lane = cs.live ? this.live : this.bulk
    for (const it of cs.items) if (!it.deleted && it.isNew) lane.push(it.messageId)
    void this.drain()
  }

  async backfillUnlabeled(): Promise<void> {
    const since = this.sinceMs?.() ?? null
    for (const id of this.repos.messages.listUnlabeled(2000, since)) this.bulk.push(id)
    await this.drain()
  }

  /**
   * Re-run classification over EVERY existing message (up to a cap). The drain loop skips messages
   * that carry a manual label, and assignAiCategory clears the prior ai-category before assigning,
   * so this re-labels existing mail under the current taxonomy without touching manual labels.
   */
  async reclassifyAll(): Promise<void> {
    for (const id of this.repos.messages.listAllIds(RECLASSIFY_LIMIT)) this.bulk.push(id)
    await this.drain()
  }

  /**
   * Build the classifier system prompt from the live taxonomy: an intro requiring ONLY the JSON
   * {"label","confidence"}, one bullet per label (name — description), then a tie-break + confidence
   * rubric. Rebuilt per classify() call so taxonomy edits take effect immediately.
   */
  private systemPrompt(defs: AiLabelDef[]): string {
    const bullets = defs.map((d) => `- "${d.name}" — ${d.description}`).join('\n')
    return (
      'You classify emails into exactly ONE category. Respond ONLY with JSON, no markdown, no preamble:\n' +
      '{"label": "<one category name below>", "confidence": <0.0-1.0>}\n\n' +
      'CATEGORIES:\n' +
      bullets +
      `\n\nPick the single most specific match. If none fit directly, choose "${OTHER_AI_LABEL_NAME}".\n\n` +
      'CONFIDENCE: 0.9-1.0 obvious; 0.7-0.8 some ambiguity; 0.5-0.7 you picked most-likely; <0.5 genuinely unsure (still pick one).'
    )
  }

  /**
   * Resolve a message to a concrete { labelId, name, confidence } under the CURRENT taxonomy
   * (read fresh from the DB so edits never see a stale cache), or null to skip assigning. The LLM
   * path validates the returned name against the live name set; on invalid/parse-fail/LLM-unavailable
   * it falls back to the heuristic and maps that built-in name onto an active def (or the
   * lowest-sort_order def when the heuristic name isn't currently active).
   */
  private async classify(m: Message): Promise<Classification | null> {
    const defs = this.repos.labels.listAiLabels()
    if (defs.length === 0) return null
    const byName = new Map(defs.map((d) => [d.name, d]))

    if (this.useLLM) {
      try {
        const out = await this.ai.chat(
          [
            { role: 'system', content: this.systemPrompt(defs) },
            {
              role: 'user',
              content: `From: ${m.from.name ?? ''} <${m.from.email}>\nSubject: ${m.subject}\n\n${stripQuotedAndSignature(m.bodyText).slice(0, 1200)}`
            }
          ],
          // deterministic single-label classification; tiny JSON output
          { json: true, temperature: 0, maxTokens: 64, role: 'small', feature: 'labeling' }
        )
        const parsed = rawLabelSchema.safeParse(JSON.parse(out))
        const def = parsed.success ? byName.get(parsed.data.label) : undefined
        if (parsed.success && def) {
          return { labelId: def.id, name: def.name, confidence: parsed.data.confidence ?? 0.75 }
        }
        this.log.warn(
          `LLM label failed validation; using heuristic. raw=${out}`
        )
      } catch (e) {
        // Don't permanently disable LLM labeling on a transient backend outage: the labeling route may
        // be briefly unreachable at boot (Ollama not up yet) or get fixed later in Settings. Fall back
        // to the heuristic for THIS message and re-attempt on the next — AIService caches its
        // availability probe so retrying stays cheap.
        if (!(e instanceof NoChatBackendError)) this.log.warn('LLM label error; using heuristic', e)
      }
    }

    // Heuristic fallback: classify to a built-in name, then map it onto an active def by name. If
    // that name isn't currently active, fall back to the fixed "Other" catch-all (lowest-sort_order
    // def only if "Other" was somehow removed/renamed).
    const guess = heuristicLabel(m)
    const def = byName.get(guess.label) ?? byName.get(OTHER_AI_LABEL_NAME) ?? defs[0]
    return { labelId: def.id, name: def.name, confidence: guess.confidence }
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.live.length > 0 || this.bulk.length > 0) {
        // Fill each batch from the live lane first so real-time mail enqueued mid-drain is picked up
        // within (at most) the current batch instead of waiting behind the entire bulk backlog.
        const batch = this.live.splice(0, BATCH)
        if (batch.length < BATCH) batch.push(...this.bulk.splice(0, BATCH - batch.length))
        const since = this.sinceMs?.() ?? null
        for (const id of batch) {
          const m = this.repos.messages.get(id)
          if (!m) continue
          // Skip mail older than the labeling cutoff: sync always pulls full history, but the user
          // pinned a date past which they don't want auto-categories assigned.
          if (since !== null && m.date < since) continue
          // don't relabel if a manual label already exists
          if (m.labels.some((l) => l.source === 'manual')) continue
          const result = await this.classify(m)
          if (!result) continue
          // AI categories are mutually exclusive: clear the prior ai-category, then assign the new
          // one — atomically — so a message ends with EXACTLY ONE ai label (manual labels untouched).
          this.repos.tx(() => this.repos.labels.assignAiCategory(id, result.labelId, result.confidence))
          this.bus.emit('labels:assigned', {
            messageId: id,
            threadId: m.threadId,
            label: result.name,
            confidence: result.confidence
          })
        }
      }
    } catch (e) {
      this.log.error('labeler failed', e)
    } finally {
      this.running = false
    }
  }
}
