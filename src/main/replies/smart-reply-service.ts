import type { ThreadId } from '@shared/domain/ids'
import type { Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { ConfigStore } from '../core/config'
import { NoChatBackendError, isAbortError, type AIService, type ChatMessage } from '../ai/types'
import { sanitizeInstruction } from '../ai/prompt-safety'
import { buildThreadContext } from '../ai/thread-context'
import type { Logger } from '../core/logger'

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
    /** Source of the user-editable Writer system prompt (read live each call). */
    private config: ConfigStore,
    private log: Logger
  ) {}

  async draftReplyStream(
    threadId: ThreadId,
    onDelta: (delta: string) => void,
    instruction?: string,
    signal?: AbortSignal,
    opts?: { signature?: string }
  ): Promise<DraftReplyStreamResult> {
    const messages = this.repos.messages.listByThread(threadId)
    if (messages.length === 0) {
      const text = 'Thanks for your message.'
      onDelta(text)
      return { text, usedLLM: false }
    }

    const subject = messages[messages.length - 1].subject || '(no subject)'
    const context = buildThreadContext(messages)
    const signature = opts?.signature?.trim() ? opts.signature.trim() : undefined

    try {
      const prompt = this.buildPrompt(subject, instruction, signature)
      let text = ''
      for await (const chunk of this.ai.chatStream(prompt, {
        // drafting is the one warm/generative task — opts into temperature explicitly
        // since the harness default is now 0 (deterministic for every other call-site).
        temperature: 0.3,
        maxTokens: 600,
        cacheableContext: context,
        role: 'writer',
        feature: 'smartReply',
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
  private buildPrompt(subject: string, instruction?: string, signature?: string): ChatMessage[] {
    const cleaned = instruction?.trim() ? sanitizeInstruction(instruction) : ''
    const steer = cleaned
      ? `The user's instruction for this reply: ${cleaned}`
      : 'Write a clear, helpful reply that moves the conversation forward.'
    // When a signature is supplied (auto-draft path) the model integrates it itself: it must END with
    // EXACTLY this block, unmodified, and add no other sign-off — so we don't mechanically concatenate
    // (which would double up the closing) and the body reads as one cohesive message.
    const sigRule = signature
      ? '\n\nEnd the reply with EXACTLY this signature block, reproduced verbatim with no changes, and add NO other sign-off or closing of your own:\n' +
        signature
      : '\n\nDo not append a signature or a templated closing line.'
    // User-editable Writer-role voice/style prompt, prepended to the structural rules. Structural
    // rules ("ONLY the body, never fabricate") stay fixed — those are correctness, not voice.
    const writerVoice = this.config.effectiveWriterPrompt()
    return [
      {
        role: 'system',
        content:
          'Your output is ONLY the email reply body — no subject line, no "Subject:", no greeting placeholder like "[Name]", no quotes, no markdown fences. The body starts immediately.\n\n' +
          writerVoice +
          sigRule
      },
      {
        role: 'user',
        content: `Subject: ${subject}\n\nThe thread history (oldest to newest) is in the reference context above.\n\nYour task: ${steer}\n\nDraft your reply to the MOST RECENT message only — do not reply to the user's own prior messages. Output ONLY the reply body.`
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
