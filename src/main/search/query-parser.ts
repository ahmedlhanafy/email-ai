import { WELL_KNOWN_FOLDERS, type WellKnownFolder } from '@shared/domain/model'

/**
 * Structured filters extracted from a raw search query. Every field is optional; an absent field
 * means "do not constrain on this dimension". These constrain the candidate set (SQL WHERE on
 * messages / labels / attachments) while the leftover free `text` drives FTS/vec ranking.
 */
export interface SearchFilters {
  /** message.from address/name contains (case-insensitive substring) */
  from?: string
  /** any of message.to/cc address/name contains (case-insensitive substring) */
  to?: string
  /** message.subject contains (case-insensitive substring) */
  subject?: string
  /** a label name (kind=category/system/folder) assigned to the message (case-insensitive) */
  label?: string
  /** a well-known folder the message lives in */
  folder?: WellKnownFolder
  /** is:unread -> true ; (no is:read negation operator is defined) */
  isUnread?: boolean
  /** is:starred -> true */
  isStarred?: boolean
  /** has:attachment -> true (depends on attachment metadata being indexed on messages) */
  hasAttachment?: boolean
  /** before:YYYY-MM-DD -> messages strictly before this instant (epoch ms, exclusive upper bound) */
  before?: number
  /** after:YYYY-MM-DD -> messages at/after this instant (epoch ms, inclusive lower bound) */
  after?: number
}

export interface ParsedQuery {
  /** Free-text remainder after operators are stripped; drives FTS/vec. Empty => pure-filter query. */
  text: string
  filters: SearchFilters
}

/** True when the parse yielded at least one structured constraint. */
export function hasAnyFilter(f: SearchFilters): boolean {
  return (
    f.from !== undefined ||
    f.to !== undefined ||
    f.subject !== undefined ||
    f.label !== undefined ||
    f.folder !== undefined ||
    f.isUnread !== undefined ||
    f.isStarred !== undefined ||
    f.hasAttachment !== undefined ||
    f.before !== undefined ||
    f.after !== undefined
  )
}

// Tokenize honoring "quoted phrases". A token is one of, in priority order:
//   1. an operator with a quoted value:  prefix:"phrase with spaces"   (group 1 = prefix, 2 = phrase)
//   2. a standalone quoted phrase:        "phrase with spaces"          (group 3 = phrase)
//   3. a bare whitespace-free run:        word  OR  prefix:value        (group 4)
// Keeping the structure lets us decide operator-vs-free-text per token without losing quoted spans.
const TOKEN_RE = /([a-z]+):"([^"]*)"|"([^"]*)"|(\S+)/gi

// operator:value for the bare (group-4) form. The quoted-value forms are handled directly.
const OPERATOR_RE = /^([a-z]+):(.*)$/i

function parseDateToEpoch(value: string): number | undefined {
  // Accept YYYY-MM-DD (the documented form). Interpret as local midnight.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return undefined
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const d = new Date(year, month - 1, day)
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return undefined
  }
  return d.getTime()
}

function asFolder(value: string): WellKnownFolder | undefined {
  const v = value.toLowerCase()
  return (WELL_KNOWN_FOLDERS as readonly string[]).includes(v) ? (v as WellKnownFolder) : undefined
}

/**
 * Parse a raw search string into free `text` + structured `filters`.
 *
 * Supported operators (case-insensitive keys; values may be "quoted phrases"):
 *   from:  to:  subject:  label:  in:/folder:  is:unread  is:starred  has:attachment
 *   before:YYYY-MM-DD  after:YYYY-MM-DD
 *
 * Anything that isn't a recognized operator (including an unknown `foo:bar`, an operator with an
 * unparseable value, or a bare word/phrase) is preserved verbatim as free text. The free-text
 * remainder is returned UNSANITIZED — sanitizeFtsQuery is applied later, after operators are removed,
 * so operator structure never reaches the FTS layer.
 */
export function parseSearchQuery(raw: string): ParsedQuery {
  const filters: SearchFilters = {}
  const freeParts: string[] = []

  // Each token is: an operator with a quoted value (key + value), a standalone quoted phrase (phrase),
  // or a bare run (raw). `original` is the verbatim span we re-emit as free text if not consumed.
  interface Token {
    key?: string
    value: string
    phrase: boolean
    original: string
  }
  const tokens: Token[] = []
  for (const match of raw.matchAll(TOKEN_RE)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      // prefix:"phrase"
      tokens.push({ key: match[1], value: match[2], phrase: false, original: match[0] })
    } else if (match[3] !== undefined) {
      // standalone "phrase"
      tokens.push({ value: match[3], phrase: true, original: match[3] })
    } else if (match[4] !== undefined) {
      // bare run (word or prefix:value)
      tokens.push({ value: match[4], phrase: false, original: match[4] })
    }
  }

  for (const tok of tokens) {
    if (tok.phrase) {
      // A standalone quoted phrase is always free text.
      if (tok.value.trim()) freeParts.push(tok.value)
      continue
    }

    let key: string
    let value: string
    if (tok.key !== undefined) {
      // prefix:"phrase" — key/value already split, value is the inner phrase verbatim.
      key = tok.key.toLowerCase()
      value = tok.value
    } else {
      const op = OPERATOR_RE.exec(tok.value)
      if (!op) {
        if (tok.value.trim()) freeParts.push(tok.value)
        continue
      }
      key = op[1].toLowerCase()
      value = op[2]
    }

    let consumed = true
    switch (key) {
      case 'from':
        if (value) filters.from = value
        else consumed = false
        break
      case 'to':
        if (value) filters.to = value
        else consumed = false
        break
      case 'subject':
        if (value) filters.subject = value
        else consumed = false
        break
      case 'label':
        if (value) filters.label = value
        else consumed = false
        break
      case 'in':
      case 'folder': {
        const folder = asFolder(value)
        if (folder) filters.folder = folder
        else consumed = false
        break
      }
      case 'is':
        if (value.toLowerCase() === 'unread') filters.isUnread = true
        else if (value.toLowerCase() === 'starred') filters.isStarred = true
        else consumed = false
        break
      case 'has':
        if (value.toLowerCase() === 'attachment' || value.toLowerCase() === 'attachments') {
          filters.hasAttachment = true
        } else consumed = false
        break
      case 'before': {
        const epoch = parseDateToEpoch(value)
        if (epoch !== undefined) filters.before = epoch
        else consumed = false
        break
      }
      case 'after': {
        const epoch = parseDateToEpoch(value)
        if (epoch !== undefined) filters.after = epoch
        else consumed = false
        break
      }
      default:
        consumed = false
    }

    if (!consumed) freeParts.push(tok.original)
  }

  return { text: freeParts.join(' ').trim(), filters }
}
