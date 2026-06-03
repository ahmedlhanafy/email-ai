import type { AccountId } from '@shared/domain/ids'
import type { AskResult, Citation } from '@shared/domain/ask'
import type { SearchResultItem } from '@shared/domain/search'
import type { Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import { NoChatBackendError, isAbortError, type AIService, type ChatMessage } from '../ai/types'
import type { SearchService } from '../search/search-service'
import type { Logger } from '../core/logger'

const RETRIEVAL_LIMIT = 6
const SNIPPET_CHARS = 500

/** Final outcome of a streamed ask, delivered to the caller after the deltas have been emitted. */
export interface AskStreamResult {
  citations: Citation[]
  usedLLM: boolean
  noEvidence: boolean
  /** The full answer text (also already streamed delta-by-delta via the onDelta callback). */
  answer: string
}

/**
 * Natural-language question answering over the mailbox: retrieve (hybrid search) -> ground -> answer
 * with citations. The on-device LLM (Ollama) synthesizes a grounded answer when available; otherwise
 * an extractive fallback returns the most relevant messages. Citations always reference real messages.
 *
 * LLM-first: when a chat backend is reachable we synthesize a grounded answer and verify every [n]
 * citation against the retrieved set — a citation survives only if the answer actually references it
 * AND its index maps to a retrieved message; dropped/hallucinated/out-of-range markers are removed
 * (never fabricated). On NoChatBackendError, any chat error, or invalid model output we fall back to
 * the deterministic extractive behavior so the app keeps working with the LLM down.
 */
export class QueryService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private search: SearchService,
    private log: Logger
  ) {}

  async ask(question: string, accountIds?: AccountId[]): Promise<AskResult> {
    const hits = await this.search.hybrid(question, { limit: RETRIEVAL_LIMIT, accountIds })

    if (hits.length === 0) {
      return {
        answer: "I couldn't find anything relevant in your mail to answer that.",
        citations: [],
        usedLLM: false,
        noEvidence: true
      }
    }

    const citations = hits.map((h) => this.toCitation(h))

    try {
      const llm = await this.answerWithLLM(question, hits, citations)
      if (llm) return llm
    } catch (e) {
      this.log.warn('nl-query LLM synthesis failed; using extractive fallback', e)
    }

    return this.extractiveFallback(hits[0].message, citations)
  }

  /**
   * Streaming variant of {@link ask}: retrieve -> ground -> synthesize, emitting answer deltas through
   * `onDelta` as they arrive (via AIService.chatStream when a backend is reachable). Resolves with the
   * final grounded citations (every [n] marker in the answer mapped to a real retrieved message;
   * dropped/hallucinated indices removed — see verifyCitations) + flags once the stream is exhausted.
   * Falls back to the extractive answer (emitted as a single delta) when there's no evidence, no chat
   * backend, or the model drifts to empty output — so the caller always gets a usable answer + a clean
   * terminal event. A caller-cancelled run (via `signal`) ends quietly with no fallback answer.
   */
  async askStream(
    question: string,
    onDelta: (delta: string) => void,
    accountIds?: AccountId[],
    signal?: AbortSignal
  ): Promise<AskStreamResult> {
    const hits = await this.search.hybrid(question, { limit: RETRIEVAL_LIMIT, accountIds })

    if (hits.length === 0) {
      const answer = "I couldn't find anything relevant in your mail to answer that."
      onDelta(answer)
      return { answer, citations: [], usedLLM: false, noEvidence: true }
    }

    const citations = hits.map((h) => this.toCitation(h))

    try {
      const messages = this.buildSynthPrompt(question, hits)
      const context = this.buildContext(hits)
      let answer = ''
      for await (const chunk of this.ai.chatStream(messages, { temperature: 0, cacheableContext: context, ...(signal ? { signal } : {}) })) {
        if (chunk.delta) {
          answer += chunk.delta
          onDelta(chunk.delta)
        }
      }
      answer = answer.trim()
      if (answer) {
        return { answer, citations: this.verifyCitations(answer, hits, citations), usedLLM: true, noEvidence: false }
      }
    } catch (e) {
      // Caller cancelled the run (renderer abandoned it): stop cleanly without streaming a fallback,
      // returning whatever (possibly partial) answer streamed so far. The handler emits the terminal
      // done so the renderer's run settles.
      if (signal?.aborted || isAbortError(e)) {
        return { answer: '', citations: [], usedLLM: false, noEvidence: false }
      }
      if (!(e instanceof NoChatBackendError)) {
        this.log.warn('nl-query streaming synthesis failed; using extractive fallback', e)
      }
    }

    // No usable LLM output: emit the deterministic extractive answer as a single delta so the renderer
    // still renders something, then terminate.
    const fb = this.extractiveFallback(hits[0].message, citations)
    onDelta(fb.answer)
    return { answer: fb.answer, citations: fb.citations, usedLLM: false, noEvidence: false }
  }

  /**
   * Grounded LLM answer whose citations are verified against the retrieved set (see verifyCitations).
   * Returns null when the model produced no usable answer (so the caller falls back to the extractive
   * path). Throws on chat-backend errors.
   */
  private async answerWithLLM(
    question: string,
    hits: SearchResultItem[],
    citations: Citation[]
  ): Promise<AskResult | null> {
    const messages = this.buildSynthPrompt(question, hits)
    const raw = await this.ai.chat(messages, { temperature: 0, cacheableContext: this.buildContext(hits) })
    const answer = raw.trim()
    if (!answer) return null

    return {
      answer,
      citations: this.verifyCitations(answer, hits, citations),
      usedLLM: true,
      noEvidence: false
    }
  }

  /** The numbered retrieved-context block (eligible for provider prompt-caching). */
  private buildContext(hits: SearchResultItem[]): string {
    return hits
      .map((h, i) => {
        const m = h.message
        const from = m.from.name ?? m.from.email
        const date = new Date(m.date).toISOString()
        const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_CHARS)
        return `[${i + 1}] subject: ${m.subject}\n    from: ${from}\n    date: ${date}\n    body: ${body}`
      })
      .join('\n\n')
  }

  private buildSynthPrompt(question: string, hits: SearchResultItem[]): ChatMessage[] {
    const context = this.buildContext(hits)
    return [
      {
        role: 'system',
        content:
          'You answer questions about the user\'s email using ONLY the numbered context provided. ' +
          'Cite every supporting source inline using its bracket number, e.g. [1] or [2]. ' +
          'If the context does not contain the answer, say you could not find it in their mail. ' +
          'Be concise and do not invent facts, senders, dates, or citation numbers.'
      },
      {
        role: 'user',
        content: `Question: ${question}\n\nContext:\n${context}\n\nAnswer (cite sources as [n]):`
      }
    ]
  }

  /**
   * Ground the answer's [n] markers to real retrieved messages. A citation survives ONLY when (a) the
   * answer text actually references it via an in-range [n] marker AND (b) that index maps to a message
   * in the retrieved set — so dropped/hallucinated/out-of-range indices are removed, never fabricated.
   * When the model cited nothing valid we anchor to the single top retrieved hit (deterministic
   * fallback) so the UI always has at least one real source to surface.
   */
  private verifyCitations(answer: string, hits: SearchResultItem[], citations: Citation[]): Citation[] {
    const cited = this.parseCitations(answer, hits.length)
      .map((n) => citations[n - 1])
      .filter((c): c is Citation => c !== undefined)
    if (cited.length > 0) return cited
    return citations.length > 0 ? [citations[0]] : []
  }

  /** Parse [n] markers, keeping only in-range, de-duplicated indices (1-based, ascending). */
  private parseCitations(text: string, count: number): number[] {
    const seen = new Set<number>()
    const re = /\[(\d+)\]/g
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      const n = Number(match[1])
      if (Number.isInteger(n) && n >= 1 && n <= count) seen.add(n)
    }
    return [...seen].sort((a, b) => a - b)
  }

  private extractiveFallback(top: Message, citations: Citation[]): AskResult {
    return {
      answer: `The most relevant message is "${top.subject}" from ${top.from.name ?? top.from.email}.`,
      citations,
      usedLLM: false,
      noEvidence: false
    }
  }

  private toCitation(hit: SearchResultItem): Citation {
    const m = hit.message
    return {
      messageId: m.id,
      threadId: m.threadId,
      subject: m.subject,
      from: m.from.name ?? m.from.email,
      date: m.date,
      snippet: m.snippet
    }
  }
}
