import { useStore } from '../store'
import { relTime } from './util'
import { useVirtualList } from '../hooks/useVirtualList'
import type { SearchFilters, SearchResultItem } from '@shared/domain/search'

/** Fixed virtualized search-row height (matches .search-row clamp in styles.css). */
const SEARCH_ROW_HEIGHT = 84
const SCROLL_THRESHOLD = 600

/** One removable operator chip derived from the parsed SearchFilters. */
interface Chip {
  key: keyof SearchFilters
  label: string
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

/** Render the parsed filters as a flat list of chips (operator name + value). */
function chipsFromFilters(f: SearchFilters): Chip[] {
  const chips: Chip[] = []
  if (f.from) chips.push({ key: 'from', label: `from: ${f.from}` })
  if (f.to) chips.push({ key: 'to', label: `to: ${f.to}` })
  if (f.subject) chips.push({ key: 'subject', label: `subject: ${f.subject}` })
  if (f.label) chips.push({ key: 'label', label: `label: ${f.label}` })
  if (f.folder) chips.push({ key: 'folder', label: `in: ${f.folder}` })
  if (f.isUnread) chips.push({ key: 'isUnread', label: 'is: unread' })
  if (f.isStarred) chips.push({ key: 'isStarred', label: 'is: starred' })
  if (f.hasAttachment) chips.push({ key: 'hasAttachment', label: 'has: attachment' })
  if (f.after != null) chips.push({ key: 'after', label: `after: ${fmtDate(f.after)}` })
  if (f.before != null) chips.push({ key: 'before', label: `before: ${fmtDate(f.before)}` })
  return chips
}

/**
 * Rebuild a raw query string from the original query with the operator token(s) for `key` removed.
 * Operators are space-delimited `name:value` tokens (value may be quoted). Used by the chip ✕ to
 * drop a single operator and re-run the search.
 */
const OPERATOR_TOKENS: Record<keyof SearchFilters, string[]> = {
  from: ['from'],
  to: ['to'],
  subject: ['subject'],
  label: ['label'],
  folder: ['in', 'folder'],
  isUnread: ['is'],
  isStarred: ['is'],
  hasAttachment: ['has'],
  before: ['before'],
  after: ['after']
}

function removeOperator(query: string, key: keyof SearchFilters): string {
  const names = OPERATOR_TOKENS[key]
  // Tokenize honoring quoted values so `subject:"foo bar"` stays intact.
  const tokens = query.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []
  const isBool = key === 'isUnread' || key === 'isStarred' || key === 'hasAttachment'
  const wanted = isBool
    ? { isUnread: 'unread', isStarred: 'starred', hasAttachment: 'attachment' }[key]
    : null
  const kept = tokens.filter((tok) => {
    const colon = tok.indexOf(':')
    if (colon === -1) return true
    const name = tok.slice(0, colon).toLowerCase()
    if (!names.includes(name)) return true
    if (wanted) {
      // is:/has: are shared op names — only drop the matching value.
      const val = tok.slice(colon + 1).replace(/^"|"$/g, '').toLowerCase()
      return val !== wanted
    }
    return false
  })
  return kept.join(' ').trim()
}

export function SearchResultsPane(): JSX.Element {
  const search = useStore((s) => s.search)
  const inboxWidth = useStore((s) => s.inboxWidth)
  const runSearch = useStore((s) => s.runSearch)
  const clearSearch = useStore((s) => s.clearSearch)
  const loadMoreSearch = useStore((s) => s.loadMoreSearch)
  const openSearchResult = useStore((s) => s.openSearchResult)

  const chips = chipsFromFilters(search.filters)
  const vlist = useVirtualList(search.items.length, SEARCH_ROW_HEIGHT)

  const onScroll = (): void => {
    const el = vlist.containerRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < SCROLL_THRESHOLD) {
      void loadMoreSearch()
    }
  }

  const dropChip = (key: keyof SearchFilters): void => {
    const next = removeOperator(search.query, key)
    if (next.trim()) void runSearch(next)
    else clearSearch()
  }

  const resultLabel =
    search.loading && search.items.length === 0
      ? 'Searching…'
      : `${search.total} result${search.total === 1 ? '' : 's'}`

  return (
    <section className="inbox search-pane" style={{ flex: `0 0 ${inboxWidth}px`, width: inboxWidth }}>
      <div className="inbox-head">
        <div className="ih-top">
          <div className="crumb">Search</div>
          <button type="button" className="compose-btn search-back" onClick={() => clearSearch()}>
            ← Inbox
          </button>
        </div>
        <h1 className="search-q">“{search.query}”</h1>
        <div className="sub">
          <b>{resultLabel}</b>
          {search.pureFilter && search.total > 0 ? ' · by date' : ''}
        </div>
        {chips.length > 0 ? (
          <div className="search-chips">
            {chips.map((c) => (
              <span key={c.key} className="schip">
                {c.label}
                <button
                  type="button"
                  className="schip-x"
                  aria-label={`Remove ${c.label}`}
                  onClick={() => dropChip(c.key)}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div
        className="list"
        ref={vlist.containerRef}
        onScroll={onScroll}
        role="list"
        aria-label="Search results"
        aria-busy={search.loading}
      >
        {search.items.length === 0 && !search.loading ? (
          <div className="inbox-empty" role="status">
            No messages match your search.
          </div>
        ) : (
          <div className="vlist-spacer" style={{ height: vlist.totalHeight }}>
            <div className="vlist-window" style={{ transform: `translateY(${vlist.offsetTop}px)` }}>
              {search.items.slice(vlist.range.start, vlist.range.end).map((item) => (
                <div key={item.message.id} className="vrow" style={{ height: SEARCH_ROW_HEIGHT }}>
                  <SearchRow item={item} onOpen={() => void openSearchResult(item.message.threadId)} />
                </div>
              ))}
            </div>
          </div>
        )}
        {search.loadingMore ? (
          <div className="list-sentinel" role="status" aria-live="polite">
            Loading…
          </div>
        ) : null}
      </div>
    </section>
  )
}

/** A single search hit: sender, subject, matched snippet, and the message date. */
function SearchRow({ item, onOpen }: { item: SearchResultItem; onOpen: () => void }): JSX.Element {
  const m = item.message
  const aiLabel = m.labels.find((l) => l.source === 'ai')?.name
  const sender = m.from.name || m.from.email || 'Unknown'
  const label = `From ${sender}: ${m.subject || 'no subject'}`
  return (
    <article
      className="mail search-row"
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="row">
        <span className="sender">{sender}</span>
        <span className="subject">{m.subject || '(no subject)'}</span>
        <span className="time">{relTime(m.date)}</span>
      </div>
      <div className="snippet">
        {aiLabel ? <span className="srow-tag">{aiLabel}</span> : null}
        {m.snippet}
      </div>
    </article>
  )
}
