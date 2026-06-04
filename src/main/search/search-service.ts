import { asMessageId, type AccountId } from '@shared/domain/ids'
import type { SearchResponse, SearchResultItem, SearchFilters } from '@shared/domain/search'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import type { Logger } from '../core/logger'
import { parseSearchQuery, hasAnyFilter, type SearchFilters as ParsedFilters } from './query-parser'
import { QUERY_EMBED_PREFIX } from './embed-scheme'

export interface SearchOptions {
  limit?: number
  offset?: number
  accountIds?: AccountId[]
}

const RRF_K = 60

/**
 * One hybrid retrieval backend used by both the Search UI (over IPC) and nl-query (in-process).
 * Parses operator syntax out of the raw query, constrains the candidate set with the structured
 * filters (SQL), then fuses sqlite-vec ANN + FTS5 keyword via Reciprocal Rank Fusion over the
 * free-text remainder. A pure-filter query (no free text) is returned ranked by date.
 */
export class SearchService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  /**
   * Full operator-aware search returning a paged envelope (items + total + parsed query). Used by the
   * 'search:query' IPC handler.
   */
  async search(rawQuery: string, opts: SearchOptions = {}): Promise<SearchResponse> {
    const limit = opts.limit ?? 20
    const offset = opts.offset ?? 0
    const parsed = parseSearchQuery(rawQuery)
    const filters = parsed.filters
    const hasFilters = hasAnyFilter(filters)
    const echo = toResponseFilters(filters)

    // Pure-filter query (operators only, no free text): SQL candidates ranked by date, paged.
    if (parsed.text.length === 0) {
      if (!hasFilters) {
        return { items: [], total: 0, filters: echo, text: '', pureFilter: true }
      }
      const ids = this.repos.search.filterCandidates(filters, opts.accountIds)
      const page = ids.slice(offset, offset + limit)
      const items: SearchResultItem[] = []
      for (const id of page) {
        const message = this.repos.messages.get(id)
        if (message) items.push({ message, score: 0 })
      }
      return { items, total: ids.length, filters: echo, text: '', pureFilter: true }
    }

    // Free-text path (optionally constrained by filters): RRF over FTS + vec, scoped to candidates.
    const candidateIds = hasFilters
      ? this.repos.search.filterCandidates(filters, opts.accountIds)
      : null
    const restrict = candidateIds ? new Set<string>(candidateIds) : undefined

    const ranked = await this.rankText(parsed.text, limit + offset, opts.accountIds, restrict)

    const items: SearchResultItem[] = []
    for (const { id, score } of ranked) {
      const message = this.repos.messages.get(asMessageId(id))
      if (!message) continue
      if (opts.accountIds && !opts.accountIds.includes(message.accountId)) continue
      items.push({ message, score })
    }
    // Exhaustive total = DISTINCT FTS matches ∩ filter candidates ∩ account scope (mirrors the same
    // MATCH/JOIN/scope used for ranking, sans limit/offset). The ranked window above only fuses the
    // top (limit+offset) rows, so items.length under-reports; this drives an accurate "N results" and
    // lets hasMore derive from total. (Pure-filter path above already returns an exact total.)
    // RRF can also surface vec-only (semantic, non-keyword) hits not in the FTS set, so floor total at
    // the number ranked across this window (offset+page) — keeps total >= shown and hasMore monotonic.
    const exact = this.repos.search.ftsMatchCount(parsed.text, opts.accountIds, restrict)
    const total = Math.max(exact, items.length)
    return {
      items: items.slice(offset, offset + limit),
      total,
      filters: echo,
      text: parsed.text,
      pureFilter: false
    }
  }

  /**
   * Legacy/in-process hybrid retrieval used by nl-query: returns a flat ranked list of items. Honors
   * operators in the query too, but ignores pagination/total. Kept for callers that just want items.
   */
  async hybrid(query: string, opts: SearchOptions = {}): Promise<SearchResultItem[]> {
    const res = await this.search(query, opts)
    return res.items
  }

  /** FTS + vec fused by RRF over the free text, restricted to a candidate set when filters are active. */
  private async rankText(
    text: string,
    want: number,
    accountIds?: AccountId[],
    restrict?: ReadonlySet<string>
  ): Promise<Array<{ id: string; score: number }>> {
    const k = Math.max(want * 3, 30)

    const fts = this.repos.search.ftsSearch(text, k, restrict)

    let vec: Array<{ messageId: string; distance: number }> = []
    try {
      // bge is asymmetric: embed the QUERY with its own instruction prefix to match the doc-side
      // prefix. Gate on the active backend so the hash fallback (prefix-insensitive) is left untouched.
      const qText =
        this.ai.capabilities().embedBackend === 'transformers' ? `${QUERY_EMBED_PREFIX}${text}` : text
      const [qVec] = await this.ai.embed([qText])
      if (qVec) {
        const raw = this.repos.search.vecSearch(Array.from(qVec), restrict ? k * 4 : k)
        vec = restrict ? raw.filter((v) => restrict.has(v.messageId)).slice(0, k) : raw
      }
    } catch (e) {
      this.log.warn('semantic search unavailable; keyword-only', e)
    }

    const scores = new Map<string, number>()
    const add = (id: string, rank: number): void => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank))
    }
    fts.forEach((h, i) => add(h.messageId, i))
    vec.forEach((h, i) => add(h.messageId, i))

    void accountIds // account scoping is applied by the caller against the hydrated message
    return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id, score]) => ({ id, score }))
  }

  semantic(query: string, limit: number): Promise<SearchResultItem[]> {
    return this.hybrid(query, { limit })
  }
}

/** Narrow the parsed filters (main-only WellKnownFolder) to the renderer-safe echo shape. */
function toResponseFilters(f: ParsedFilters): SearchFilters {
  const out: SearchFilters = {}
  if (f.from !== undefined) out.from = f.from
  if (f.to !== undefined) out.to = f.to
  if (f.subject !== undefined) out.subject = f.subject
  if (f.label !== undefined) out.label = f.label
  if (f.folder !== undefined) out.folder = f.folder
  if (f.isUnread !== undefined) out.isUnread = f.isUnread
  if (f.isStarred !== undefined) out.isStarred = f.isStarred
  if (f.hasAttachment !== undefined) out.hasAttachment = f.hasAttachment
  if (f.before !== undefined) out.before = f.before
  if (f.after !== undefined) out.after = f.after
  return out
}
