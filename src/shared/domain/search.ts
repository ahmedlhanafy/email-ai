import type { Message } from './model'

export interface SearchResultItem {
  message: Message
  score: number
}

/**
 * Structured filters the renderer can surface (e.g. as removable chips) alongside results. Mirrors
 * the main-process query parser's SearchFilters but kept renderer-safe (no main-only imports). All
 * fields optional; dates are epoch ms. `before` is an exclusive upper bound, `after` inclusive lower.
 */
export interface SearchFilters {
  from?: string
  to?: string
  subject?: string
  label?: string
  folder?: string
  isUnread?: boolean
  isStarred?: boolean
  hasAttachment?: boolean
  before?: number
  after?: number
}

/**
 * Result envelope for 'search:query'. `items` are the page returned (ranked); `total` is the full
 * count of messages matching the structured filters + free-text match (so the UI can show "N results"
 * and paginate). `filters` echoes what the parser extracted from the raw query so the renderer can
 * render the active operators; `text` is the free-text remainder that drove FTS/vec (empty for a
 * pure-filter query). `pureFilter` is true when there was no free text (results ranked by date).
 */
export interface SearchResponse {
  items: SearchResultItem[]
  total: number
  filters: SearchFilters
  text: string
  pureFilter: boolean
}
