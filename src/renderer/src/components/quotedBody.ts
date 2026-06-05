/**
 * Quoted reply-chain splitter. Thread messages embed the full prior chain, so the reading pane
 * repeats text down the thread. We detect the TRAILING quoted run and split the body into a `main`
 * (the new message) and `quoted` (the collapsible chain). Pure: HTML splitting parses the
 * ALREADY-SANITIZED fragment with DOMParser (its own throwaway document) and the plain-text path is
 * a line scan. Conservative on purpose — if the non-quoted part would be empty we collapse nothing.
 */

export interface QuoteSplit {
  /** The new (non-quoted) message — always rendered. */
  main: string
  /** The trailing quoted reply-chain, or null when none was found (render everything as today). */
  quoted: string | null
}

/* Structural markers that, as a top-level child, START a quoted run. */
const QUOTE_SELECTOR = [
  'blockquote.gmail_quote',
  'div.gmail_quote',
  'blockquote[type="cite"]',
  '#divRplyFwdMsg',
  '#appendonsend',
  'div[id^="divRplyFwdMsg"]',
  'div[id^="x_"]'
].join(',')

/* "On <when>, <name> <email> wrote:" (our util.ts shape) + a few localized closers. Bounded so it
   can't span the whole document. */
const ATTR_RE =
  /^\s*(On|Le|Am|El|Il)\b[\s\S]{0,400}?\b(wrote|schrieb|a [ée]crit|escribi[óo]|ha scritto)\s*:\s*$/i

/* A quoted-header line: "From: …" / "Sent: …" etc. (Outlook), incl. a few localized leads. */
const HEADER_RE = /^\s*(From|Sent|To|Subject|Cc|Date|De|Von|Da|Para|Objet|Gesendet)\s*:/i

function isWhitespaceNode(n: Node): boolean {
  return n.nodeType === Node.TEXT_NODE && (n.textContent || '').trim() === ''
}

function isHeaderLineEl(el: Element): boolean {
  return HEADER_RE.test((el.textContent || '').trim())
}

function isAttributionEl(el: Element): boolean {
  return ATTR_RE.test((el.textContent || '').trim())
}

/** A node that is acceptable as part of the trailing quoted run (so we never collapse new prose). */
function isQuoteLikeNode(n: Node): boolean {
  if (isWhitespaceNode(n)) return true
  if (n.nodeType !== Node.ELEMENT_NODE) return false
  const el = n as Element
  if (el.tagName === 'BR') return true
  if (el.tagName === 'HR') return true
  if (el.tagName === 'BLOCKQUOTE') return true
  if (el.matches(QUOTE_SELECTOR)) return true
  if (isHeaderLineEl(el)) return true
  if (isAttributionEl(el)) return true
  // Outlook wraps the quoted body in a plain <div> that merely CONTAINS a marker.
  if (el.querySelector?.(QUOTE_SELECTOR)) return true
  return false
}

/** True if every node from `from`..end is whitespace or quote-like (a genuine trailing chain). */
function isTrailingRunQuoted(kids: Node[], from: number): boolean {
  for (let i = from; i < kids.length; i++) {
    if (!isQuoteLikeNode(kids[i])) return false
  }
  return true
}

/** Next non-whitespace sibling element after index i, or null. */
function nextMeaningful(kids: Node[], i: number): Element | null {
  for (let j = i + 1; j < kids.length; j++) {
    if (isWhitespaceNode(kids[j])) continue
    return kids[j].nodeType === Node.ELEMENT_NODE ? (kids[j] as Element) : null
  }
  return null
}

/** True if any node carries visible main content (text or media) — the empty-main guard. */
function hasVisibleContent(nodes: Node[]): boolean {
  return nodes.some((n) => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent || '').trim() !== ''
    if (n.nodeType !== Node.ELEMENT_NODE) return false
    const el = n as Element
    return (el.textContent || '').trim() !== '' || el.querySelector('img,video') != null
  })
}

/** Index of the first top-level child that starts an all-quoted trailing run, or -1. */
function findBoundaryIndex(kids: Node[]): number {
  for (let i = 0; i < kids.length; i++) {
    const n = kids[i]
    if (n.nodeType !== Node.ELEMENT_NODE) continue
    const el = n as Element
    // STRONG markers: unambiguous client-inserted quote containers (Gmail/Outlook). Once one appears
    // as a top-level node — or wraps the rest — everything from here down is the chain, even if the
    // quoted body that follows is plain markup with no further markers.
    if (el.matches(QUOTE_SELECTOR) || el.querySelector(QUOTE_SELECTOR)) return i
    // WEAK markers: a bare <blockquote>, an "On … wrote:" attribution, an <hr>/header lead-in. These
    // can also occur inside genuine new prose, so only treat as the boundary when the ENTIRE remainder
    // looks quoted (conservative guard against eating the new message).
    let weak = false
    if (el.tagName === 'BLOCKQUOTE') weak = true
    else if (isAttributionEl(el)) {
      const next = nextMeaningful(kids, i)
      if (next && (next.tagName === 'BLOCKQUOTE' || next.matches(QUOTE_SELECTOR))) weak = true
    } else if (el.tagName === 'HR') {
      const next = nextMeaningful(kids, i)
      if (next && (isHeaderLineEl(next) || isAttributionEl(next) || next.matches(QUOTE_SELECTOR)))
        weak = true
    } else if (isHeaderLineEl(el)) {
      weak = true // bare "From: …" header block
    }
    if (weak && isTrailingRunQuoted(kids, i)) return i
  }
  return -1
}

export function splitHtmlQuote(html: string): QuoteSplit {
  if (!html || html.trim() === '') return { main: html, quoted: null }
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const kids = Array.from(doc.body.childNodes)
  const boundary = findBoundaryIndex(kids)
  if (boundary < 0) return { main: html, quoted: null }
  const mainNodes = kids.slice(0, boundary)
  if (!hasVisibleContent(mainNodes)) return { main: html, quoted: null }
  const mainEl = doc.createElement('div')
  mainNodes.forEach((n) => mainEl.appendChild(n.cloneNode(true)))
  const quotedEl = doc.createElement('div')
  kids.slice(boundary).forEach((n) => quotedEl.appendChild(n.cloneNode(true)))
  return { main: mainEl.innerHTML, quoted: quotedEl.innerHTML }
}

const TEXT_ATTR = /^\s*(On|Le|Am|El|Il)\b.*\b(wrote|schrieb|a [ée]crit|escribi[óo]|ha scritto):\s*$/i
const TEXT_ORIG = /^\s*-{2,}\s*Original Message\s*-{2,}/i

function nextNonEmpty(lines: string[], i: number): string {
  for (let j = i + 1; j < lines.length; j++) if (lines[j].trim() !== '') return lines[j]
  return ''
}

function textRestIsQuoted(lines: string[], from: number): boolean {
  for (let i = from; i < lines.length; i++) {
    const l = lines[i]
    if (l.trim() === '') continue
    if (l.startsWith('>') || TEXT_ATTR.test(l) || TEXT_ORIG.test(l) || HEADER_RE.test(l)) continue
    return false
  }
  return true
}

export function splitTextQuote(text: string): QuoteSplit {
  if (!text || text.trim() === '') return { main: text, quoted: null }
  const lines = text.split('\n')
  let boundary = -1
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i]
    let isStart = false
    if (TEXT_ATTR.test(ln)) isStart = true
    else if (TEXT_ORIG.test(ln)) isStart = true
    else if (ln.startsWith('>')) isStart = true
    else if (HEADER_RE.test(ln) && HEADER_RE.test(nextNonEmpty(lines, i))) isStart = true
    if (!isStart) continue
    if (textRestIsQuoted(lines, i)) {
      boundary = i
      break
    }
  }
  if (boundary < 0) return { main: text, quoted: null }
  const mainLines = lines.slice(0, boundary)
  if (mainLines.join('').trim() === '') return { main: text, quoted: null }
  const main = mainLines.join('\n').replace(/\s+$/, '')
  const quoted = lines.slice(boundary).join('\n')
  return { main, quoted }
}
