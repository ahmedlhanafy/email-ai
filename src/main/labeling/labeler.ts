import { z } from 'zod'
import type { LabelId, MessageId } from '@shared/domain/ids'
import type { ChangeSet } from '@shared/domain/events'
import {
  AI_LABELS,
  AI_LABEL_COLORS,
  type AiLabelName,
  type Message
} from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import { stripQuotedAndSignature } from '../ai/text-clean'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'
import { heuristicLabel, type LabelGuess } from './heuristics'

const BATCH = 8

const labelSchema = z.object({
  label: z.enum(AI_LABELS),
  confidence: z.number().min(0).max(1).optional()
})

export interface LabelerOptions {
  /** allow LLM classification via Ollama; falls back to heuristics on any failure */
  useLLM?: boolean
}

/**
 * Classifies every incoming message into the AI taxonomy. LLM-first (Ollama, JSON output, zod-
 * validated) with a deterministic heuristic fallback that always works offline. Manual labels win
 * over AI (handled at the message_labels source level).
 */
export class Labeler {
  private labelIds = new Map<string, LabelId>()
  private queue: MessageId[] = []
  private running = false
  private useLLM: boolean

  constructor(
    private repos: Repositories,
    private ai: AIService,
    private bus: EventBus,
    private log: Logger,
    opts?: LabelerOptions
  ) {
    this.useLLM = opts?.useLLM ?? true
  }

  onChangeSet(cs: ChangeSet): void {
    for (const it of cs.items) if (!it.deleted && it.isNew) this.queue.push(it.messageId)
    void this.drain()
  }

  async backfillUnlabeled(): Promise<void> {
    for (const id of this.repos.messages.listUnlabeled(2000)) this.queue.push(id)
    await this.drain()
  }

  private labelId(name: AiLabelName): LabelId {
    let id = this.labelIds.get(name)
    if (!id) {
      id = this.repos.labels.ensureLabel({
        accountId: null,
        name,
        kind: 'system',
        color: AI_LABEL_COLORS[name]
      })
      this.labelIds.set(name, id)
    }
    return id
  }

  private async classify(m: Message): Promise<LabelGuess> {
    if (this.useLLM) {
      try {
        const out = await this.ai.chat(
          [
            {
              role: 'system',
              content:
                'You classify emails into exactly ONE category. Respond ONLY with JSON, no markdown, no preamble:\n' +
                '{"label": "<one category below>", "confidence": <0.0-1.0>}\n\n' +
                'CATEGORIES (pick the MOST SPECIFIC first):\n' +
                '1. "Action needed" — recipient MUST do, decide, approve, or reply. Requests, approvals, decisions, deadlines the recipient owns. e.g. "approve the Q3 budget by Friday".\n' +
                '2. "Awaiting reply" — recipient already acted and now WAITS on the other party. e.g. "pending your sign-off", "we\'re waiting to hear back".\n' +
                '3. "Meeting" — calendar invite, sync, standup, reschedule. Tag as Meeting even if it has action items. e.g. "1:1 Friday 3pm".\n' +
                '4. "Receipt" — transactional/automated: order, invoice, payment, password reset. e.g. "Order #123 shipped".\n' +
                '5. "Newsletter" — bulk/digest/marketing, unsubscribe present. e.g. "weekly digest".\n' +
                '6. "Social" — casual, personal, social-network notification. e.g. "grab coffee?", LinkedIn notification.\n' +
                '7. "FYI" — informational only, fits none above, no action required.\n\n' +
                'DECISION TREE: calendar invite→Meeting; automated/transactional→Receipt; bulk/marketing→Newsletter; personal/social→Social; asks for action/decision/reply→Action needed; recipient replied & waiting→Awaiting reply; else→FYI. Overdue payment→Action needed (not Receipt).\n\n' +
                'CONFIDENCE: 0.9-1.0 obvious; 0.7-0.8 some ambiguity; 0.5-0.7 you picked most-likely; <0.5 genuinely unsure (still pick one).'
            },
            {
              role: 'user',
              content: `From: ${m.from.name ?? ''} <${m.from.email}>\nSubject: ${m.subject}\n\n${stripQuotedAndSignature(m.bodyText).slice(0, 1200)}`
            }
          ],
          // deterministic single-label classification; tiny JSON output
          { json: true, temperature: 0, maxTokens: 64 }
        )
        const parsed = labelSchema.safeParse(JSON.parse(out))
        if (parsed.success) {
          return { label: parsed.data.label, confidence: parsed.data.confidence ?? 0.75 }
        }
        this.log.warn(
          `LLM label failed validation; using heuristic. error=${parsed.error.message} raw=${out}`
        )
      } catch (e) {
        if (e instanceof NoChatBackendError) this.useLLM = false
        else this.log.warn('LLM label error; using heuristic', e)
      }
    }
    return heuristicLabel(m)
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.splice(0, BATCH)
        for (const id of batch) {
          const m = this.repos.messages.get(id)
          if (!m) continue
          // don't relabel if a manual label already exists
          if (m.labels.some((l) => l.source === 'manual')) continue
          const guess = await this.classify(m)
          const labelId = this.labelId(guess.label)
          // AI categories are mutually exclusive: clear the prior ai-category, then assign the new
          // one — atomically — so a message ends with EXACTLY ONE ai label (manual labels untouched).
          this.repos.tx(() => this.repos.labels.assignAiCategory(id, labelId, guess.confidence))
          this.bus.emit('labels:assigned', {
            messageId: id,
            threadId: m.threadId,
            label: guess.label,
            confidence: guess.confidence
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
