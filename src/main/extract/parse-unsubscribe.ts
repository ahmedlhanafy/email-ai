import type { UnsubscribeInfo } from '@shared/domain/model'

/**
 * Parse the RFC 2369 `List-Unsubscribe` header (and the RFC 8058 `List-Unsubscribe-Post` companion)
 * into structured opt-out metadata.
 *
 * `List-Unsubscribe` is a comma-separated list of angle-bracketed URIs, e.g.
 *   <mailto:unsub@example.com?subject=unsubscribe>, <https://example.com/unsub?id=123>
 * `List-Unsubscribe-Post` (when present) is `List-Unsubscribe=One-Click`, which — paired with an
 * https endpoint — signals the sender accepts a one-click POST (no human confirmation page).
 *
 * Returns undefined when no usable opt-out URI is found.
 */
export function parseUnsubscribe(
  listUnsubscribe: string | null | undefined,
  listUnsubscribePost?: string | null | undefined
): UnsubscribeInfo | undefined {
  if (!listUnsubscribe) return undefined

  let httpUrl: string | undefined
  let mailto: string | undefined
  let mailtoSubject: string | undefined
  let mailtoBody: string | undefined

  // Pull every <...> token; tolerate whitespace and missing brackets on malformed headers.
  const tokens = listUnsubscribe.match(/<([^>]+)>/g)?.map((t) => t.slice(1, -1).trim()) ?? []
  const candidates = tokens.length > 0 ? tokens : listUnsubscribe.split(',').map((s) => s.trim())

  for (const raw of candidates) {
    const uri = raw.trim()
    if (!uri) continue
    if (/^mailto:/i.test(uri)) {
      if (mailto) continue
      const withoutScheme = uri.replace(/^mailto:/i, '')
      const qIndex = withoutScheme.indexOf('?')
      mailto = (qIndex >= 0 ? withoutScheme.slice(0, qIndex) : withoutScheme).trim()
      if (qIndex >= 0) {
        const params = new URLSearchParams(withoutScheme.slice(qIndex + 1))
        mailtoSubject = params.get('subject') ?? undefined
        mailtoBody = params.get('body') ?? undefined
      }
    } else if (/^https?:/i.test(uri)) {
      // Prefer the first https endpoint; only fall back to http if no https was seen.
      if (!httpUrl || (/^http:/i.test(httpUrl) && /^https:/i.test(uri))) httpUrl = uri
    }
  }

  if (!httpUrl && !mailto) return undefined

  const oneClick =
    !!httpUrl &&
    !!listUnsubscribePost &&
    /list-unsubscribe\s*=\s*one-click/i.test(listUnsubscribePost)

  return {
    ...(httpUrl ? { httpUrl } : {}),
    ...(mailto ? { mailto } : {}),
    ...(mailtoSubject ? { mailtoSubject } : {}),
    ...(mailtoBody ? { mailtoBody } : {}),
    oneClick
  }
}
