import type { Message, EmailAddress } from '@shared/domain/model'
import type { ComposePrefill } from '../store'
import { escapeHtml, plainTextToHtml, sanitizeComposeHtml } from './richText'

export function relTime(ms: number): string {
  const diff = Date.now() - ms
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function displayName(a: EmailAddress): string {
  return a.name || a.email
}

/** Build the quoted-original block prepended to a reply/forward body. */
function quoteOriginal(m: Message): string {
  const when = new Date(m.date).toLocaleString()
  const body = m.bodyText.trim().length > 0 ? m.bodyText : m.snippet
  const quoted = body
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
  return `\n\nOn ${when}, ${displayName(m.from)} <${m.from.email}> wrote:\n${quoted}`
}

/**
 * Build the HTML quoted-original block (an attribution line + a <blockquote>). When the original
 * message had HTML we quote that markup (sanitized); otherwise we promote the plain text to HTML.
 * Leading <br>s give the user a blank area above the quote to type their reply.
 */
function quoteOriginalHtml(m: Message): string {
  const when = new Date(m.date).toLocaleString()
  const attribution = `On ${escapeHtml(when)}, ${escapeHtml(displayName(m.from))} &lt;${escapeHtml(
    m.from.email
  )}&gt; wrote:`
  const inner =
    m.bodyHtml && m.bodyHtml.trim().length > 0
      ? sanitizeComposeHtml(m.bodyHtml)
      : plainTextToHtml(m.bodyText.trim().length > 0 ? m.bodyText : m.snippet)
  return `<br><br><div>${attribution}</div><blockquote style="margin:0 0 0 0.8ex;border-left:2px solid #ccc;padding-left:1ex">${inner}</blockquote>`
}

function withPrefix(subject: string, prefix: 'Re: ' | 'Fwd: '): string {
  const s = subject.trim()
  return s.toLowerCase().startsWith(prefix.toLowerCase()) ? s : `${prefix}${s}`
}

/** Reply prefill: To = original sender, "Re: …", quoted original, inReplyTo/thread carried. */
export function replyPrefill(m: Message, threadSubject: string): ComposePrefill {
  return {
    accountId: m.accountId,
    threadId: m.threadId,
    inReplyToMessageId: m.id,
    to: [m.from],
    subject: withPrefix(m.subject || threadSubject, 'Re: '),
    bodyText: quoteOriginal(m),
    bodyHtml: quoteOriginalHtml(m)
  }
}

/**
 * Reply-all prefill: To = sender; Cc = original To + Cc minus me (the account's own addresses).
 */
export function replyAllPrefill(
  m: Message,
  threadSubject: string,
  myAddresses: string[]
): ComposePrefill {
  const mine = new Set(myAddresses.map((a) => a.toLowerCase()))
  const seen = new Set<string>([m.from.email.toLowerCase()])
  const cc: EmailAddress[] = []
  for (const a of [...m.to, ...m.cc]) {
    const key = a.email.toLowerCase()
    if (mine.has(key) || seen.has(key)) continue
    seen.add(key)
    cc.push(a)
  }
  return {
    accountId: m.accountId,
    threadId: m.threadId,
    inReplyToMessageId: m.id,
    to: [m.from],
    cc,
    subject: withPrefix(m.subject || threadSubject, 'Re: '),
    bodyText: quoteOriginal(m),
    bodyHtml: quoteOriginalHtml(m)
  }
}

/** Forward prefill: empty recipients, "Fwd: …", quoted original, original attachments carried. */
export function forwardPrefill(
  m: Message,
  threadSubject: string,
  attachments: ComposePrefill['attachments']
): ComposePrefill {
  return {
    accountId: m.accountId,
    // A forward starts a new conversation: no thread/inReplyTo carried.
    subject: withPrefix(m.subject || threadSubject, 'Fwd: '),
    bodyText: quoteOriginal(m),
    bodyHtml: quoteOriginalHtml(m),
    attachments
  }
}
