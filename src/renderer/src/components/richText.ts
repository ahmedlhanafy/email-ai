import DOMPurify from 'dompurify'

/**
 * Compose-side rich-text helpers. The composer edits a contentEditable surface that produces an
 * HTML body (bodyHtml). Outgoing mail is multipart/alternative, so we also derive a plain-text
 * fallback (bodyText) from the HTML for the text/plain part + snippets.
 *
 * This is intentionally separate from emailHtml.ts (which sanitizes INBOUND, hostile email markup
 * for reading and blocks remote images). Here we sanitize our OWN editor output to a small, safe
 * allow-list of formatting tags before persisting/sending.
 */

/** Escape text so it is safe to interpolate into compose HTML. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Sanitize editor-produced HTML to a conservative allow-list (the tags our toolbar can create
 * plus common structural tags from pasted content). Scripts/styles/handlers are stripped.
 */
export function sanitizeComposeHtml(html: string): string {
  return String(
    DOMPurify.sanitize(html, {
      ALLOWED_TAGS: [
        'p', 'br', 'div', 'span',
        'b', 'strong', 'i', 'em', 'u', 's', 'strike',
        'ul', 'ol', 'li',
        'a',
        'blockquote',
        'h1', 'h2', 'h3', 'h4',
        'pre', 'code'
      ],
      ALLOWED_ATTR: ['href', 'title', 'target', 'rel'],
      ALLOW_DATA_ATTR: false
    })
  )
}

/** True when the string contains any HTML tag (used to decide HTML vs plain quoting). */
export function looksLikeHtml(s: string | null | undefined): boolean {
  return typeof s === 'string' && /<[a-z][\s\S]*>/i.test(s)
}

/** Convert plain text to minimal HTML (escaped, newlines -> <br>) for seeding the editor. */
export function plainTextToHtml(text: string): string {
  if (text === '') return ''
  return escapeHtml(text).replace(/\n/g, '<br>')
}

/**
 * Derive a readable plain-text fallback from compose HTML. Block elements become line breaks,
 * <br> becomes a newline, list items get a "- " prefix, then tags are stripped and entities decoded.
 * Runs in the renderer so it can lean on the DOM for entity decoding.
 */
export function htmlToPlainText(html: string): string {
  if (html === '') return ''
  // Normalize structural breaks before stripping tags.
  let s = html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|tr|h[1-6]|blockquote|pre)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '- ')
  // Strip any remaining tags.
  s = s.replace(/<[^>]+>/g, '')
  // Decode HTML entities via the DOM.
  const el = document.createElement('textarea')
  el.innerHTML = s
  s = el.value
  // Collapse 3+ newlines and trim trailing whitespace per line.
  return s
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
}
