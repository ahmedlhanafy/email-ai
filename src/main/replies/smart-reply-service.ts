import type { ThreadId } from '@shared/domain/ids'
import type { Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { ConfigStore } from '../core/config'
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
    const context = this.buildContext(messages)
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

  /** Max length of a user steering instruction once spliced into the prompt. */
  private static readonly INSTRUCTION_CAP = 280

  /**
   * Neutralize a raw user steering instruction before splicing it into the prompt. Ollama (and to a
   * lesser extent cloud backends) have no built-in guardrails against prompt injection, so we (a) cap
   * length to keep the instruction from dominating/overflowing the prompt and (b) strip common
   * injection cues — role markers, "ignore previous"-style overrides, and markdown/code fences — so a
   * malicious thread/instruction can't redirect the drafting system prompt.
   */
  private sanitizeInstruction(raw: string): string {
    let s = raw.replace(/\s+/g, ' ').trim()
    // Strip markdown/code fences and obvious role markers that could re-open the prompt structure.
    s = s.replace(/```+/g, ' ')
    s = s.replace(/^\s*(system|assistant|user|developer)\s*:/gi, ' ')
    s = s.replace(/\b(system|assistant|user|developer)\s*:/gi, ' ')
    // Neutralize override phrases ("ignore previous/above instructions", "disregard the system prompt").
    s = s.replace(
      /\b(ignore|disregard|forget|override)\b[^.!?]*\b(previous|above|prior|earlier|system|all)\b[^.!?]*/gi,
      ' '
    )
    s = s.replace(/\s+/g, ' ').trim()
    if (s.length > SmartReplyService.INSTRUCTION_CAP) {
      s = s.slice(0, SmartReplyService.INSTRUCTION_CAP).trim()
    }
    return s
  }

  private buildPrompt(subject: string, instruction?: string, signature?: string): ChatMessage[] {
    const cleaned = instruction?.trim() ? this.sanitizeInstruction(instruction) : ''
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
