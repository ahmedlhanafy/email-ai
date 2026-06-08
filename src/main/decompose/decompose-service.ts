import { z } from 'zod'
import type { ThreadId } from '@shared/domain/ids'
import type { EmailBreakdown, DecomposeResult } from '@shared/domain/decompose'
import type { Repositories } from '../storage/repositories'
import type { AIService, ChatMessage } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import { buildThreadContext } from '../ai/thread-context'
import type { Logger } from '../core/logger'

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
    const context = buildThreadContext(messages, { includeSubject: true })

    let out: string
    try {
      out = await this.ai.chat(this.buildPrompt(subject, context), {
        json: true,
        temperature: 0,
        maxTokens: 700,
        role: 'agent',
        feature: 'decompose'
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
