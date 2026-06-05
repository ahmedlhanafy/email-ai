import DOMPurify from 'dompurify'

/**
 * Reading-fidelity HTML pipeline for email bodies.
 *
 * Email HTML is hostile: it may carry tracking pixels, scripts, event handlers and
 * remote resources. We render it inside a sandboxed <iframe srcdoc> (see EmailBody),
 * but defense-in-depth means we still sanitize the markup with DOMPurify first. Remote
 * images render by default; callers can pass allowRemoteImages=false to strip them.
 */

/** Attributes that can pull a remote resource we want to block until the user opts in. */
const REMOTE_URL_ATTRS = ['src', 'srcset', 'background', 'poster'] as const

/** True for URLs that are NOT inline/self-contained (i.e. would hit the network). */
function isRemoteUrl(value: string): boolean {
  const v = value.trim().toLowerCase()
  if (v === '') return false
  if (v.startsWith('data:') || v.startsWith('cid:') || v.startsWith('blob:')) return false
  // Everything else (http:, https:, //, protocol-relative, bare paths) is treated as remote.
  return true
}

let hookInstalled = false

/**
 * Install a one-time DOMPurify hook that rewrites remote resource URLs to data-* holds
 * when the module-scoped `loadRemoteImages` flag (set immediately before each sanitize call
 * and reset after) is false. Because DOMPurify runs synchronously, this stays per-call
 * deterministic.
 */
function ensureHook(): void {
  if (hookInstalled) return
  hookInstalled = true
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const el = node as Element
    if (loadRemoteImages) return
    for (const attr of REMOTE_URL_ATTRS) {
      const val = el.getAttribute(attr)
      if (val && isRemoteUrl(val)) {
        el.setAttribute(`data-blocked-${attr}`, val)
        el.removeAttribute(attr)
      }
    }
    // Drop CSS that references remote url()s (background-image trackers).
    const style = el.getAttribute('style')
    if (style && /url\(\s*['"]?\s*(https?:)?\/\//i.test(style)) {
      el.setAttribute('data-blocked-style', style)
      el.removeAttribute('style')
    }
  })
}

/** Module-scoped flag read by the hook; set immediately before each sanitize call. */
let loadRemoteImages = false

export interface SanitizeResult {
  html: string
  /** true when the original markup contained at least one blocked remote resource. */
  hadRemote: boolean
}

/**
 * Sanitize an email HTML string. When `allowRemoteImages` is false, remote image/resource
 * URLs are stripped and `hadRemote` reports whether any were present (to show the banner).
 */
export function sanitizeEmailHtml(html: string, allowRemoteImages: boolean): SanitizeResult {
  ensureHook()
  loadRemoteImages = allowRemoteImages

  // Detect remote refs on the raw input so the banner shows even if sanitization removed them.
  const hadRemote = /<[^>]+(src|srcset|background|poster)\s*=\s*['"]?\s*(https?:)?\/\//i.test(html)

  const clean = DOMPurify.sanitize(html, {
    // Sandboxed iframe already blocks scripts; we still forbid them at the markup level.
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'base', 'link', 'meta'],
    FORBID_ATTR: ['srcdoc'],
    ALLOW_DATA_ATTR: true,
    ADD_ATTR: ['target'],
    WHOLE_DOCUMENT: false,
    RETURN_TRUSTED_TYPE: false
  })

  loadRemoteImages = false
  return { html: String(clean), hadRemote }
}
