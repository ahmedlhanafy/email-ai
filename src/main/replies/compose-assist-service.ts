import type { ComposeAssistKind } from '@shared/ipc/contract'
import type { ConfigStore } from '../core/config'
import { NoChatBackendError, isAbortError, type AIService, type ChatMessage } from '../ai/types'
import type { Logger } from '../core/logger'

/** Cap on the body we feed the model (chars). Keeps a long draft from overflowing the prompt. */
const BODY_CAP = 6000

export interface ComposeAssistRequest {
  kind: ComposeAssistKind
  /** Steer for 'generate' (what the email should say); ignored by the rewrite kinds. */
  instruction?: string
  /** Light context for the model (never altered). */
  subject?: string
  /** The current compose body. Required input for every rewrite kind; may be empty for 'generate'. */
  bodyText: string
  /** Light context: who the email is to (a display/email string). */
  to?: string
}

export interface ComposeAssistStreamResult {
  /** The full accumulated body (also streamed delta-by-delta via onDelta). */
  text: string
  usedLLM: boolean
}

/**
 * AI compose assist: generate a brand-new email body from an instruction, or rewrite an existing body
 * (improve / shorten / formal / friendly / grammar), streaming the result token-by-token. Modeled on
 * SmartReplyService: same NEVER-fabricate guardrails, the same instruction sanitization, and the same
 * templated/no-op fallback when no chat backend is reachable. Works with whichever chat backend
 * AIService resolves (cloud or Ollama).
 */
export class ComposeAssistService {
  constructor(
    private ai: AIService,
    /** Source of the user-editable Writer system prompt (read live each call). */
    private config: ConfigStore,
    private log: Logger
  ) {}

  async draftStream(
    req: ComposeAssistRequest,
    onDelta: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<ComposeAssistStreamResult> {
    const body = (req.bodyText ?? '').slice(0, BODY_CAP)

    try {
      const prompt = this.buildPrompt(req, body)
      let text = ''
      for await (const chunk of this.ai.chatStream(prompt, {
        // Generative task: opt into a little warmth (the harness default is deterministic 0).
        temperature: 0.3,
        maxTokens: 800,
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
      // Caller cancelled (renderer abandoned the run): stop cleanly, no fallback.
      if (signal?.aborted || isAbortError(e)) {
        return { text: '', usedLLM: false }
      }
      if (!(e instanceof NoChatBackendError)) {
        this.log.warn('compose-assist streaming failed; using fallback', e)
      }
    }

    const fb = this.fallback(req, body)
    if (fb) onDelta(fb)
    return { text: fb, usedLLM: false }
  }

  /** Max length of a user steering instruction once spliced into the prompt. */
  private static readonly INSTRUCTION_CAP = 280

  /**
   * Neutralize a raw user steering instruction before splicing it into the prompt (same rationale as
   * SmartReplyService): (a) cap length so it can't dominate/overflow the prompt and (b) strip common
   * injection cues — role markers, "ignore previous"-style overrides, and markdown/code fences — so a
   * malicious instruction can't redirect the system prompt.
   */
  private sanitizeInstruction(raw: string): string {
    let s = raw.replace(/\s+/g, ' ').trim()
    s = s.replace(/```+/g, ' ')
    s = s.replace(/^\s*(system|assistant|user|developer)\s*:/gi, ' ')
    s = s.replace(/\b(system|assistant|user|developer)\s*:/gi, ' ')
    s = s.replace(
      /\b(ignore|disregard|forget|override)\b[^.!?]*\b(previous|above|prior|earlier|system|all)\b[^.!?]*/gi,
      ' '
    )
    s = s.replace(/\s+/g, ' ').trim()
    if (s.length > ComposeAssistService.INSTRUCTION_CAP) {
      s = s.slice(0, ComposeAssistService.INSTRUCTION_CAP).trim()
    }
    return s
  }

  /** Structural rules (output shape, no fabrication) — fixed; the user voice is splicd in per-call. */
  private static readonly STRUCTURAL_RULES =
    'Your output is ONLY the email body text — no subject line, no "Subject:", no greeting placeholder like "[Name]", no sign-off template, no quotes, no markdown fences. The body starts immediately and ends after the last sentence.'

  private buildPrompt(req: ComposeAssistRequest, body: string): ChatMessage[] {
    const ctx: string[] = []
    if (req.subject?.trim()) ctx.push(`Subject: ${req.subject.trim()}`)
    if (req.to?.trim()) ctx.push(`To: ${req.to.trim()}`)
    const context = ctx.length > 0 ? `${ctx.join('\n')}\n\n` : ''

    let task: string
    if (req.kind === 'generate') {
      const cleaned = req.instruction?.trim() ? this.sanitizeInstruction(req.instruction) : ''
      const steer = cleaned || 'Write a clear, helpful email body appropriate to the subject above.'
      task = `Write a brand-new email body that accomplishes the following: ${steer}\n\nOutput ONLY the email body.`
    } else {
      const directive = ComposeAssistService.REWRITE_DIRECTIVES[req.kind]
      task = `${directive}\n\nThe email body to rewrite:\n"""\n${body}\n"""\n\nOutput ONLY the rewritten email body — same facts, no new information.`
    }

    const systemContent =
      ComposeAssistService.STRUCTURAL_RULES + '\n\n' + this.config.effectiveWriterPrompt()
    return [
      { role: 'system', content: systemContent },
      { role: 'user', content: `${context}${task}` }
    ]
  }

  /** Per-kind rewrite instruction. 'generate' is handled separately (it has no source body). */
  private static readonly REWRITE_DIRECTIVES: Record<
    Exclude<ComposeAssistKind, 'generate'>,
    string
  > = {
    improve:
      'Rewrite the email body below to be clearer, stronger, and better organized. Preserve its meaning and every fact.',
    shorten: 'Rewrite the email body below to be concise, keeping every key point and all facts.',
    formal: 'Rewrite the email body below in a professional, formal tone. Preserve its meaning and every fact.',
    friendly: 'Rewrite the email body below in a warm, friendly tone. Preserve its meaning and every fact.',
    grammar:
      'Fix ONLY grammar, spelling, and punctuation in the email body below. Preserve the exact wording, meaning, tone, and structure — change nothing else.'
  }

  /**
   * Offline fallback when no chat backend is reachable: for 'generate' return a short neutral template
   * the user can edit; for every rewrite kind return the original body unchanged (a no-op is safer than
   * a degraded local rewrite).
   */
  private fallback(req: ComposeAssistRequest, body: string): string {
    if (req.kind === 'generate') {
      return 'Hi,\n\nI wanted to reach out regarding this. I will follow up with more detail shortly.\n\nBest regards'
    }
    return body
  }
}
