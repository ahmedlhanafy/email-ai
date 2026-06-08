// src/main/extract/body-unsubscribe.ts — dependency-free (regex-only) fallback that recovers a message's
// unsubscribe link by scraping the rendered HTML body. This is the fallback used when the RFC 2369
// `List-Unsubscribe` header is absent — which is the case for all already-synced mail, where the header was
// never captured (unsubscribe_json is NULL). Anchors are scraped with regex (no DOM/JSDOM), matched against
// unsubscribe/opt-out keywords in their text/href/title, and the best http(s)/mailto candidate is returned.

/** Decode the handful of HTML entities that show up in scraped hrefs (&amp; -> & etc.). */
function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
}

/** Strip tags + collapse whitespace from an anchor's inner HTML to recover its visible text. */
function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

/** Matches the language senders use to label an opt-out link (in anchor text, href, title, or aria-label). */
const UNSUB_RE =
  /unsubscribe|unsub|opt[\s_-]?out|email preferences|manage (your )?(preferences|subscription|email)|stop receiving|remove me|no longer (wish|want)/i

/** The tighter subset that signals a *primary* unsubscribe link (preferred over a generic "manage" link). */
const STRONG_RE = /unsubscribe|opt[\s_-]?out/i

/** Pull the title/aria-label attribute values out of an anchor's opening tag (for keyword matching). */
function attrText(openTag: string): string {
  const title = openTag.match(/\btitle\s*=\s*["']([^"']*)["']/i)?.[1] ?? ''
  const aria = openTag.match(/\baria-label\s*=\s*["']([^"']*)["']/i)?.[1] ?? ''
  return `${title} ${aria}`
}

// Cap anchors scanned so a pathological email can't blow up the regex loop.
const MAX_ANCHORS = 400

// Anchor scraper: bounded, non-greedy captures of the opening tag (group 1) and inner HTML (group 2),
// tolerant of double/single quoted and unquoted hrefs. Kept defensive against catastrophic backtracking.
const ANCHOR_RE = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi
const HREF_RE = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s">]+))/i

/**
 * Scan a message's rendered HTML body for its unsubscribe link and return the best candidate URL(s).
 * Prefers an anchor whose visible text says "unsubscribe"/"opt out"; otherwise the first keyword match.
 * Returns http(s) as `httpUrl` and mailto (scheme stripped) as `mailto`; undefined when none is found.
 */
export function extractBodyUnsubscribe(
  bodyHtml: string | null | undefined
): { httpUrl?: string; mailto?: string } | undefined {
  if (!bodyHtml) return undefined

  // Collect every keyword-matching anchor, remembering whether its visible text strongly matches.
  let strong: { href: string; rawHref: string } | undefined
  let firstMatch: { href: string; rawHref: string } | undefined

  let m: RegExpExecArray | null
  let scanned = 0
  ANCHOR_RE.lastIndex = 0
  while ((m = ANCHOR_RE.exec(bodyHtml)) !== null) {
    if (++scanned > MAX_ANCHORS) break

    const openTag = m[1] ?? ''
    const innerHtml = m[2] ?? ''

    const hrefMatch = openTag.match(HREF_RE)
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '').trim()
    if (!rawHref) continue

    const innerText = stripTags(innerHtml)
    const isMatch =
      UNSUB_RE.test(innerText) || UNSUB_RE.test(rawHref) || UNSUB_RE.test(attrText(openTag))
    if (!isMatch) continue

    const href = decodeEntities(rawHref).trim()
    if (!/^https?:/i.test(href) && !/^mailto:/i.test(href)) continue

    if (!firstMatch) firstMatch = { href, rawHref }
    // Prefer a link whose *visible text* clearly says unsubscribe/opt out.
    if (!strong && STRONG_RE.test(innerText)) strong = { href, rawHref }
  }

  const chosen = strong ?? firstMatch
  if (!chosen) return undefined

  const href = chosen.href
  if (/^https?:/i.test(href)) return { httpUrl: href }
  if (/^mailto:/i.test(href)) {
    const withoutScheme = href.replace(/^mailto:/i, '')
    const qIndex = withoutScheme.indexOf('?')
    const mailto = (qIndex >= 0 ? withoutScheme.slice(0, qIndex) : withoutScheme).trim()
    if (mailto) return { mailto }
  }
  return undefined
}
