// src/main/extract/action-extractor.ts — deterministic, dependency-free (regex-only) extractor that
// lifts a message's "next step" links (flight check-in, recruiter apply, payment, RSVP, tracking, doc
// view, meeting join, verify) into grounded UiAction CTAs, plus an "Add to calendar" action for any .ics
// attachment. URLs come straight from the body, so they are inherently grounded (anti-phishing). No DOM,
// no new deps — anchors and bare urls are scraped with regex, classified by host/path + anchor/subject
// keywords, deduped, denoised, and returned highest-priority first (capped).
import type { Message } from '@shared/domain/model'
import type { UiAction } from '@shared/domain/ui-dsl'

export type ActionCategory =
  | 'check-in'
  | 'apply'
  | 'pay'
  | 'rsvp'
  | 'view'
  | 'track'
  | 'verify'
  | 'join'
  | 'download'
  | 'event'
  | 'generic'

export interface ExtractedAction {
  action: UiAction
  category: ActionCategory
  priority: number
}

/** A candidate link harvested from the body before classification: its url + any human anchor text. */
interface Candidate {
  url: string
  text: string
}

/** Default human label per category (sans-serif operate-text). */
const CATEGORY_LABEL: Record<ActionCategory, string> = {
  'check-in': 'Check in',
  apply: 'Apply',
  pay: 'Pay',
  rsvp: 'RSVP',
  view: 'View',
  track: 'Track package',
  verify: 'Verify',
  join: 'Join',
  download: 'Download',
  event: 'Add to calendar',
  generic: 'Open link'
}

/** Base priority per category: check-in/apply/pay/rsvp high, verify/join/track mid, the rest low. */
const CATEGORY_PRIORITY: Record<ActionCategory, number> = {
  'check-in': 90,
  apply: 88,
  pay: 86,
  rsvp: 84,
  event: 82,
  verify: 60,
  join: 58,
  track: 56,
  view: 40,
  download: 38,
  generic: 20
}

const CAP = 6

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

/** Normalize a url for dedup + grounding comparison: trim, lowercase host, drop a trailing slash. */
function normalizeUrl(url: string): string {
  let u = url.trim()
  try {
    const parsed = new URL(u)
    parsed.hash = ''
    let out = parsed.toString()
    if (out.endsWith('/') && !parsed.search) out = out.slice(0, -1)
    return out
  } catch {
    if (u.endsWith('/')) u = u.slice(0, -1)
    return u
  }
}

/** http/https only — everything else (mailto:, tel:, javascript:, data:) is rejected upstream. */
function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico)(\?|#|$)/i
const SOCIAL_RE = /\b(facebook|twitter|x|instagram|linkedin|youtube|t\.co|pinterest|tiktok)\.[a-z]/i
const NOISE_RE =
  /(unsubscribe|list-manage|listmanage|view[\s\-_+%20]*(in[\s\-_+%20]*browser|online)|email[\s\-_+%20]*preferences|manage[\s\-_+%20]*(preferences|subscription)|privacy|terms|\bpolicy\b|cookie|opt[\s\-_]*out)/i

/** Drop links that are footer noise, social icons, tracking pixels, or raw images. */
function isNoise(c: Candidate): boolean {
  const url = c.url
  const text = c.text
  if (IMAGE_RE.test(url)) return true
  if (NOISE_RE.test(url) || NOISE_RE.test(text)) return true
  if (SOCIAL_RE.test(url)) return true
  // open/click tracking redirectors with no human text are pure beacons — keep only if labeled.
  if (!text && /\b(track|click|open|beacon|pixel|wf\/open|\/o\/|\/c\/)\b/i.test(url)) return true
  return false
}

/** Classify a surviving link by url host/path + its anchor text + the message subject/sender. */
function classify(c: Candidate, context: string): ActionCategory {
  const hay = `${c.url} ${c.text} ${context}`.toLowerCase()
  if (/check[\s\-_]?in|checkin|boarding|boarding[\s\-_]?pass/.test(hay)) return 'check-in'
  if (/\bapply\b|application|job|career|greenhouse|lever\.co|myworkday|workday/.test(hay)) return 'apply'
  if (/\bpay\b|payment|invoice|billing|checkout|past[\s\-_]?due|amount[\s\-_]?due/.test(hay)) return 'pay'
  if (/\brsvp\b|respond|confirm[\s\-_]?attendance|are[\s\-_]?you[\s\-_]?coming|accept[\s\-_]?invite/.test(hay))
    return 'rsvp'
  if (/zoom\.us|meet\.google|teams\.microsoft|webex|\bwhereby\b|\bjoin\b(?!t)/.test(hay)) return 'join'
  if (/\btrack(ing)?\b|shipment|parcel|delivery|where[\s\-_]?is[\s\-_]?my/.test(hay)) return 'track'
  if (/\bverify\b|confirm[\s\-_]?email|activate|validation|confirm[\s\-_]?your/.test(hay)) return 'verify'
  if (/\.pdf(\?|#|$)|download|receipt|statement|\bdocument\b/.test(hay)) {
    return /download|\.pdf/.test(hay) ? 'download' : 'view'
  }
  if (/\bview\b|\bopen\b|read[\s\-_]?more|details/.test(hay)) return 'view'
  return 'generic'
}

/**
 * Extract grounded contextual actions from a message: a ranked set of 'link' CTAs lifted from the body,
 * plus an 'Add to calendar' action for any .ics attachment. Returns highest-priority first, capped at
 * ~6. Pure/deterministic — same message in, same actions out.
 */
export function extractActions(message: Message): ExtractedAction[] {
  const candidates: Candidate[] = []
  const seen = new Set<string>()

  const push = (rawUrl: string, text: string): void => {
    const url = decodeEntities(rawUrl).trim()
    if (!isHttpUrl(url)) return
    const norm = normalizeUrl(url)
    if (seen.has(norm)) return
    const candidate: Candidate = { url, text: stripTags(text) }
    if (isNoise(candidate)) {
      // still mark seen so a bare-url duplicate of the same noise link is skipped too.
      seen.add(norm)
      return
    }
    seen.add(norm)
    candidates.push(candidate)
  }

  // (a) anchors from bodyHtml: capture href + visible inner text.
  const html = message.bodyHtml ?? ''
  if (html) {
    const anchorRe = /<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
    let m: RegExpExecArray | null
    while ((m = anchorRe.exec(html)) !== null) push(m[1], m[2] ?? '')
  }

  // (b) bare http(s) urls from bodyText (anchored urls already captured above are deduped).
  const text = message.bodyText ?? ''
  if (text) {
    const bareRe = /https?:\/\/[^\s<>"')\]]+/gi
    let m: RegExpExecArray | null
    while ((m = bareRe.exec(text)) !== null) push(m[0].replace(/[.,;:!?]+$/, ''), '')
  }

  const fromName = message.from?.name ?? ''
  const fromEmail = message.from?.email ?? ''
  const context = `${message.subject} ${fromName} ${fromEmail}`

  const out: ExtractedAction[] = []
  for (const c of candidates) {
    const category = classify(c, context)
    // Prefer links carrying meaningful anchor text (a real CTA over a bare/footer url).
    const textBonus = c.text.length > 0 ? 5 : 0
    const action: UiAction = {
      kind: 'link',
      label: CATEGORY_LABEL[category],
      url: c.url,
      messageId: message.id
    }
    out.push({ action, category, priority: CATEGORY_PRIORITY[category] + textBonus })
  }

  // Calendar: any attachment that is an .ics invite (by mimeType or filename) becomes a high-priority
  // 'Add to calendar' action reusing messageId + args.attachmentId.
  const ics = (message.attachments ?? []).find(
    (a) => /calendar/i.test(a.mimeType) || /\.ics$/i.test(a.filename)
  )
  if (ics) {
    out.push({
      action: {
        kind: 'calendar',
        label: CATEGORY_LABEL.event,
        messageId: message.id,
        args: { attachmentId: ics.id }
      },
      category: 'event',
      priority: CATEGORY_PRIORITY.event
    })
  }

  out.sort((a, b) => b.priority - a.priority)
  return out.slice(0, CAP)
}
