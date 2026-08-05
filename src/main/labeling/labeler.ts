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
import { yieldToEventLoop } from '../core/event-loop'
import { heuristicLabel } from './heuristics'

// Messages classified per LLM call. The model gets a numbered list of up to this many emails and
// returns one {index,label,confidence} object per email, so a backlog costs ~1 round-trip per 20
// messages instead of one call each. Also the splice size for the drain queues.
const LABEL_BATCH = 20

// Up to this many existing messages are re-enqueued by a manual "Re-label inbox" sweep.
const RECLASSIFY_LIMIT = 5000

// The model returns one object per email: its index (so we can map the answer back to the right
// message), the chosen label name, and a confidence. We validate the name against the live taxonomy
// ourselves (membership check) since the set is dynamic.
const rawLabelSchema = z.object({
  index: z.number().int().nonnegative(),
  label: z.string(),
  confidence: z.number().min(0).max(1).optional()
})
// JSON-mode output is wrapped in an object (top-level arrays are rejected by some providers' JSON mode).
const batchLabelSchema = z.object({ labels: z.array(rawLabelSchema) })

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
   * {"labels":[{"index","label","confidence"}]} (one object per email), one bullet per label
   * (name — description), then a tie-break + confidence rubric. Rebuilt per call so taxonomy edits
   * take effect immediately.
   */
  private systemPrompt(defs: AiLabelDef[]): string {
    const bullets = defs.map((d) => `- "${d.name}" — ${d.description}`).join('\n')
    return (
      'You classify emails into exactly ONE category each. You are given a numbered list of emails.\n' +
      'Respond ONLY with JSON, no markdown, no preamble:\n' +
      '{"labels": [{"index": <email number>, "label": "<one category name below>", "confidence": <0.0-1.0>}, ...]}\n' +
      'Return exactly one object per email, reusing the [index] shown for that email.\n\n' +
      'CATEGORIES:\n' +
      bullets +
      `\n\nPick the single most specific match for each email. If none fit directly, choose "${OTHER_AI_LABEL_NAME}".\n\n` +
      'CONFIDENCE: 0.9-1.0 obvious; 0.7-0.8 some ambiguity; 0.5-0.7 you picked most-likely; <0.5 genuinely unsure (still pick one).'
    )
  }

  /**
   * Resolve a built-in heuristic guess for `m` onto a concrete def under the live taxonomy. If the
   * guessed name isn't currently active, fall back to the fixed "Other" catch-all (or the
   * lowest-sort_order def only if "Other" was somehow removed/renamed).
   */
  private heuristicClassify(m: Message, byName: Map<string, AiLabelDef>, defs: AiLabelDef[]): Classification {
    const guess = heuristicLabel(m)
    const def = byName.get(guess.label) ?? byName.get(OTHER_AI_LABEL_NAME) ?? defs[0]
    return { labelId: def.id, name: def.name, confidence: guess.confidence }
  }

  /**
   * Classify a batch of messages in a SINGLE LLM call, returning one Classification per input message,
   * index-aligned to `msgs`. The taxonomy is read fresh from the DB (so edits never see a stale cache).
   * The LLM returns one {index,label,confidence} object per email; each is validated against the live
   * name set. Any email the model skips, mislabels, or — when the whole call parse-fails or the backend
   * is unavailable — the entire batch, falls back to the deterministic heuristic. Returns an empty
   * array only when no taxonomy exists. Caller guarantees `msgs` is non-empty.
   */
  private async classifyBatch(msgs: Message[]): Promise<Classification[]> {
    const defs = this.repos.labels.listAiLabels()
    if (defs.length === 0) return []
    const byName = new Map(defs.map((d) => [d.name, d]))

    // index -> the LLM's validated answer; only holds entries the model actually returned correctly.
    const llm = new Map<number, Classification>()
    if (this.useLLM) {
      try {
        const user = msgs
          .map(
            (m, i) =>
              `Email [${i}]:\nFrom: ${m.from.name ?? ''} <${m.from.email}>\nSubject: ${m.subject}\n${stripQuotedAndSignature(m.bodyText).slice(0, 1200)}`
          )
          .join('\n\n')
        const out = await this.ai.chat(
          [
            { role: 'system', content: this.systemPrompt(defs) },
            { role: 'user', content: user }
          ],
          // one batched, deterministic classification call; output is one small object per email, so
          // scale the token budget with the batch size (plus headroom for the wrapper).
          { json: true, temperature: 0, maxTokens: 48 * msgs.length + 64, role: 'small', feature: 'labeling' }
        )
        const parsed = batchLabelSchema.safeParse(JSON.parse(out))
        if (parsed.success) {
          for (const item of parsed.data.labels) {
            const def = byName.get(item.label)
            if (def && item.index < msgs.length) {
              llm.set(item.index, { labelId: def.id, name: def.name, confidence: item.confidence ?? 0.75 })
            }
          }
        } else {
          this.log.warn(`LLM batch label failed validation; using heuristic. raw=${out}`)
        }
      } catch (e) {
        // Don't permanently disable LLM labeling on a transient backend outage: the labeling route may
        // be briefly unreachable at boot (Ollama not up yet) or get fixed later in Settings. Fall back
        // to the heuristic for THIS batch and re-attempt on the next — AIService caches its
        // availability probe so retrying stays cheap.
        if (!(e instanceof NoChatBackendError)) this.log.warn('LLM batch label error; using heuristic', e)
      }
    }

    // Prefer the LLM's per-email answer; heuristic fills any index it didn't return validly.
    return msgs.map((m, i) => llm.get(i) ?? this.heuristicClassify(m, byName, defs))
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.live.length > 0 || this.bulk.length > 0) {
        // The heuristic path is entirely synchronous, and awaiting its resolved Promise only queues
        // another microtask. Yield a macrotask between bounded batches so IPC/window input can run.
        await yieldToEventLoop()
        // Fill each batch from the live lane first so real-time mail enqueued mid-drain is picked up
        // within (at most) the current batch instead of waiting behind the entire bulk backlog.
        const batch = this.live.splice(0, LABEL_BATCH)
        if (batch.length < LABEL_BATCH) batch.push(...this.bulk.splice(0, LABEL_BATCH - batch.length))
        const since = this.sinceMs?.() ?? null

        // Resolve + filter the batch down to the messages we should actually classify, before the
        // single LLM call — skipped messages must not consume an index in the batched request.
        const eligible: Message[] = []
        for (const id of batch) {
          const m = this.repos.messages.get(id)
          if (!m) continue
          // Skip mail older than the labeling cutoff: sync always pulls full history, but the user
          // pinned a date past which they don't want auto-categories assigned.
          if (since !== null && m.date < since) continue
          // don't relabel if a manual label already exists
          if (m.labels.some((l) => l.source === 'manual')) continue
          eligible.push(m)
        }
        if (eligible.length === 0) continue

        const results = await this.classifyBatch(eligible)
        let assignedCount = 0
        let lastAssigned:
          | { messageId: MessageId; threadId: Message['threadId']; label: string; confidence: number }
          | undefined
        for (let i = 0; i < eligible.length; i++) {
          const m = eligible[i]
          const result = results[i]
          if (!result) continue
          // AI categories are mutually exclusive: clear the prior ai-category, then assign the new
          // one — atomically — so a message ends with EXACTLY ONE ai label (manual labels untouched).
          this.repos.tx(() => this.repos.labels.assignAiCategory(m.id, result.labelId, result.confidence))
          assignedCount++
          lastAssigned = {
            messageId: m.id,
            threadId: m.threadId,
            label: result.name,
            confidence: result.confidence
          }
        }
        // Consumers only need an invalidation/progress signal, not one renderer IPC message per DB
        // row. Report the completed batch once and preserve its true assignment count for dev status.
        if (lastAssigned) {
          this.bus.emit('labels:assigned', { ...lastAssigned, count: assignedCount })
        }
      }
    } catch (e) {
      this.log.error('labeler failed', e)
    } finally {
      this.running = false
    }
  }
}
