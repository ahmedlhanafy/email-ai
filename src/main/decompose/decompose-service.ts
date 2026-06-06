import { z } from 'zod'
import type { ThreadId } from '@shared/domain/ids'
import type { Message } from '@shared/domain/model'
import type { EmailBreakdown, DecomposeResult } from '@shared/domain/decompose'
import type { Repositories } from '../storage/repositories'
import type { AIService, ChatMessage } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import type { Logger } from '../core/logger'

/** Per-message body budget when assembling thread context (chars). Keeps the prompt within ctx. */
const PER_MESSAGE_CHARS = 1200
/** How many of the most-recent messages to include as decomposition context. */
const RECENT_MESSAGES = 6
/** Total context budget across all included messages (chars). */
const CONTEXT_BUDGET = 6000

/** Tolerant shape: arrays may be missing (default []); strings default to empty. */
const breakdownSchema = z.object({
  tldr: z.string().optional(),
  keyPoints: z.array(z.string()).optional(),
  asks: z.array(z.string()).optional(),
  deadlines: z.array(z.string()).optional(),
  suggestedReply: z.string().optional()
})

/**
 * Decomposes an email thread into its parts for fast triage — a one-sentence TL;DR, the key points,
 * what the sender is asking, any explicit deadlines, and a short ready-to-send reply. One JSON-mode
 * LLM call grounded ONLY in the thread; the model is told to never invent facts. When no chat backend
 * is reachable or the output is unusable we return { aiAvailable: false } (mirroring BriefService — no
 * fabrication). An empty thread yields a minimal breakdown so the card still renders; never throws.
 */
export class DecomposeService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  async decompose(threadId: ThreadId): Promise<DecomposeResult> {
    const messages = this.repos.messages
      .listByThread(threadId)
      .slice()
      .sort((a, b) => a.date - b.date)

    if (messages.length === 0) {
      const breakdown: EmailBreakdown = {
        threadId,
        tldr: 'Empty thread.',
        keyPoints: [],
        asks: [],
        deadlines: [],
        suggestedReply: ''
      }
      return { aiAvailable: true, breakdown }
    }

    const subject = messages[messages.length - 1].subject || '(no subject)'
    const context = this.buildContext(messages)

    let out: string
    try {
      out = await this.ai.chat(this.buildPrompt(subject, context), {
        json: true,
        temperature: 0,
        maxTokens: 700,
        feature: 'ask'
      })
    } catch (e) {
      if (e instanceof NoChatBackendError) this.log.warn('no chat backend; suppressing decompose')
      else this.log.warn('decompose generation error; suppressing decompose', e)
      return { aiAvailable: false }
    }

    let raw: unknown
    try {
      raw = JSON.parse(out)
    } catch {
      this.log.warn(`decompose LLM returned non-JSON; suppressing. raw=${out}`)
      return { aiAvailable: false }
    }
    const parsed = breakdownSchema.safeParse(raw)
    if (!parsed.success) {
      this.log.warn(`decompose LLM failed validation; suppressing. error=${parsed.error.message} raw=${out}`)
      return { aiAvailable: false }
    }

    const d = parsed.data
    const breakdown: EmailBreakdown = {
      threadId,
      tldr: d.tldr?.trim() || 'No summary available.',
      keyPoints: d.keyPoints ?? [],
      asks: d.asks ?? [],
      deadlines: d.deadlines ?? [],
      suggestedReply: d.suggestedReply?.trim() ?? ''
    }
    return { aiAvailable: true, breakdown }
  }

  /** Subject + most-recent message bodies, oldest-first, trimmed to the context budget. */
  private buildContext(messages: Message[]): string {
    const recent = messages.slice(-RECENT_MESSAGES)
    const parts: string[] = []
    let used = 0
    // Walk newest-first so when we hit the budget we keep the most relevant (latest) turns, then
    // re-order oldest-first for natural reading order in the prompt.
    for (let i = recent.length - 1; i >= 0; i--) {
      const m = recent[i]
      const from = m.from.name ?? m.from.email
      const date = new Date(m.date).toISOString()
      const subject = m.subject || '(no subject)'
      const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, PER_MESSAGE_CHARS)
      const block = `Subject: ${subject}\nFrom: ${from}\nDate: ${date}\n${body}`
      if (used + block.length > CONTEXT_BUDGET && parts.length > 0) break
      used += block.length
      parts.unshift(block)
    }
    return parts.join('\n\n---\n\n')
  }

  private buildPrompt(subject: string, context: string): ChatMessage[] {
    return [
      {
        role: 'system',
        content:
          'You break an email thread into its parts for fast triage. Use ONLY facts present in the thread — NEVER invent names, dates, numbers, or commitments. Respond ONLY with JSON: {"tldr":"<one sentence>","keyPoints":["..."],"asks":["what they want you to do"],"deadlines":["explicit dates only"],"suggestedReply":"<short ready-to-send reply, 2-4 sentences, no placeholders>"}. Keep arrays short and specific; empty arrays are fine.'
      },
      {
        role: 'user',
        content: `Subject: ${subject}\n\nThread (oldest to newest):\n\n${context}`
      }
    ]
  }
}
