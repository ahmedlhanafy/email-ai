import type { ThreadId } from '@shared/domain/ids'
import type { Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import { NoChatBackendError, isAbortError, type AIService, type ChatMessage } from '../ai/types'
import type { Logger } from '../core/logger'

/** Per-message body budget when assembling thread context (chars). Keeps the prompt within ctx. */
const PER_MESSAGE_CHARS = 1200
/** How many of the most-recent messages to include as reply context. */
const RECENT_MESSAGES = 6
/** Total context budget across all included messages (chars). */
const CONTEXT_BUDGET = 6000

export interface DraftReplyStreamResult {
  /** The full accumulated reply body (also streamed delta-by-delta via onDelta). */
  text: string
  usedLLM: boolean
}

/**
 * Smart reply / smart compose: given a thread, draft a suggested reply body, streaming it token-by-
 * token. Context is the thread subject + the most recent message bodies (trimmed to a char budget),
 * plus an optional user instruction. The model is told to NEVER fabricate facts. Works with whichever
 * chat backend AIService resolves (cloud or Ollama); when no backend is reachable it streams a short
 * deterministic templated draft so the feature still produces something offline.
 */
export class SmartReplyService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  async draftReplyStream(
    threadId: ThreadId,
    onDelta: (delta: string) => void,
    instruction?: string,
    signal?: AbortSignal
  ): Promise<DraftReplyStreamResult> {
    const messages = this.repos.messages.listByThread(threadId)
    if (messages.length === 0) {
      const text = 'Thanks for your message.'
      onDelta(text)
      return { text, usedLLM: false }
    }

    const subject = messages[messages.length - 1].subject || '(no subject)'
    const context = this.buildContext(messages)

    try {
      const prompt = this.buildPrompt(subject, instruction)
      let text = ''
      for await (const chunk of this.ai.chatStream(prompt, {
        temperature: 0.3,
        maxTokens: 600,
        cacheableContext: context,
        ...(signal ? { signal } : {})
      })) {
        if (chunk.delta) {
          text += chunk.delta
          onDelta(chunk.delta)
        }
      }
      text = text.trim()
      if (text) return { text, usedLLM: true }
    } catch (e) {
      // Caller cancelled (renderer abandoned the draft): stop cleanly, no templated fallback.
      if (signal?.aborted || isAbortError(e)) {
        return { text: '', usedLLM: false }
      }
      if (!(e instanceof NoChatBackendError)) {
        this.log.warn('smart-reply streaming failed; using templated draft', e)
      }
    }

    const fb = this.templatedDraft(messages)
    onDelta(fb)
    return { text: fb, usedLLM: false }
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
      const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, PER_MESSAGE_CHARS)
      const block = `From: ${from}\nDate: ${date}\n${body}`
      if (used + block.length > CONTEXT_BUDGET && parts.length > 0) break
      used += block.length
      parts.unshift(block)
    }
    return parts.join('\n\n---\n\n')
  }

  private buildPrompt(subject: string, instruction?: string): ChatMessage[] {
    const steer = instruction?.trim()
      ? `The user's instruction for this reply: ${instruction.trim()}`
      : 'Write a clear, helpful reply that moves the conversation forward.'
    return [
      {
        role: 'system',
        content:
          'You draft email replies on behalf of the user. Use ONLY the facts present in the provided ' +
          'thread context. NEVER invent facts, names, dates, commitments, numbers, or links. Output ' +
          'ONLY the reply body text — no subject line, no "Subject:", no greeting placeholders like ' +
          '"[Name]", no sign-off placeholders, no surrounding quotes or markdown fences. Match a ' +
          'professional, concise tone. If the context is insufficient to answer something, keep the ' +
          'reply general rather than guessing.'
      },
      {
        role: 'user',
        content: `Subject: ${subject}\n\n${steer}\n\nDraft the reply body now:`
      }
    ]
  }

  /** Deterministic offline fallback: a short, safe stub the user can edit. */
  private templatedDraft(messages: Message[]): string {
    const last = messages[messages.length - 1]
    const name = last.from.name?.split(' ')[0]
    const hi = name ? `Hi ${name},` : 'Hi,'
    return `${hi}\n\nThanks for your message. I'll take a look and follow up shortly.\n\nBest regards`
  }
}
