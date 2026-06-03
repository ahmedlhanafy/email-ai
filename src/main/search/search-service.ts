import { asMessageId, type AccountId } from '@shared/domain/ids'
import type { SearchResultItem } from '@shared/domain/search'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import type { Logger } from '../core/logger'

export interface SearchOptions {
  limit?: number
  accountIds?: AccountId[]
}

const RRF_K = 60

/**
 * One hybrid retrieval backend used by both the Search UI (over IPC) and nl-query (in-process).
 * Fuses sqlite-vec ANN + FTS5 keyword via Reciprocal Rank Fusion.
 */
export class SearchService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  async hybrid(query: string, opts: SearchOptions = {}): Promise<SearchResultItem[]> {
    const limit = opts.limit ?? 20
    const k = Math.max(limit * 3, 30)

    const fts = this.repos.search.ftsSearch(query, k)

    let vec: Array<{ messageId: string; distance: number }> = []
    try {
      const [qVec] = await this.ai.embed([query])
      if (qVec) vec = this.repos.search.vecSearch(Array.from(qVec), k)
    } catch (e) {
      this.log.warn('semantic search unavailable; keyword-only', e)
    }

    const scores = new Map<string, number>()
    const add = (id: string, rank: number): void => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank))
    }
    fts.forEach((h, i) => add(h.messageId, i))
    vec.forEach((h, i) => add(h.messageId, i))

    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1])

    const items: SearchResultItem[] = []
    for (const [id, score] of ranked) {
      const message = this.repos.messages.get(asMessageId(id))
      if (!message) continue
      if (opts.accountIds && !opts.accountIds.includes(message.accountId)) continue
      items.push({ message, score })
      if (items.length >= limit) break
    }
    return items
  }

  semantic(query: string, limit: number): Promise<SearchResultItem[]> {
    return this.hybrid(query, { limit })
  }
}
