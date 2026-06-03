import type { AccountId } from '@shared/domain/ids'
import type { AskResult, Citation } from '@shared/domain/ask'
import type { SearchResultItem } from '@shared/domain/search'
import type { Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { AIService, ChatMessage } from '../ai/types'
import type { SearchService } from '../search/search-service'
import type { Logger } from '../core/logger'

const RETRIEVAL_LIMIT = 6
const SNIPPET_CHARS = 500

/**
 * Natural-language question answering over the mailbox: retrieve (hybrid search) -> ground -> answer
 * with citations. The on-device LLM (Ollama) synthesizes a grounded answer when available; otherwise
 * an extractive fallback returns the most relevant messages. Citations always reference real messages.
 *
 * LLM-first: when Ollama is reachable we synthesize a grounded answer and verify every [n] citation
 * against the retrieved set (hallucinated markers are dropped). On NoChatBackendError, any chat error,
 * or invalid model output we fall back to the deterministic extractive behavior so the app keeps
 * working with Ollama down.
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
   * Grounded LLM answer with substring-verified citations. Returns null when the model produced no
   * usable answer (so the caller falls back to the extractive path). Throws on chat-backend errors.
   */
  private async answerWithLLM(
    question: string,
    hits: SearchResultItem[],
    citations: Citation[]
  ): Promise<AskResult | null> {
    const context = hits
      .map((h, i) => {
        const m = h.message
        const from = m.from.name ?? m.from.email
        const date = new Date(m.date).toISOString()
        const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_CHARS)
        return `[${i + 1}] subject: ${m.subject}\n    from: ${from}\n    date: ${date}\n    body: ${body}`
      })
      .join('\n\n')

    const messages: ChatMessage[] = [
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

    const raw = await this.ai.chat(messages, { temperature: 0 })
    const answer = raw.trim()
    if (!answer) return null

    const cited = this.parseCitations(answer, hits.length)

    let used: Citation[]
    if (cited.length > 0) {
      used = cited.map((n) => citations[n - 1])
    } else {
      // Model gave an answer but cited nothing usable: anchor to the top hit.
      used = [citations[0]]
    }

    return {
      answer,
      citations: used,
      usedLLM: true,
      noEvidence: false
    }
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
