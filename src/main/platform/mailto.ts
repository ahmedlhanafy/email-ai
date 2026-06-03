import type { EmailAddress } from '@shared/domain/model'
import type { IpcEventMap } from '@shared/ipc/contract'

/** The renderer-bound payload of a parsed `mailto:` deep link (a subset of the compose:new event). */
export type ParsedMailto = IpcEventMap['compose:new']

/**
 * Parse a `mailto:` URL into a compose:new payload. Returns null for anything that isn't a mailto:
 * link. Handles RFC 6068 shape: comma-separated recipients in the path plus `?to=&cc=&bcc=&subject=
 * &body=` query params. Percent-decoding is applied; malformed parts are skipped rather than thrown.
 */
export function parseMailto(raw: string): ParsedMailto | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!/^mailto:/i.test(trimmed)) return null

  // Split scheme from "<recipients>?<query>". Use the first '?' as the query delimiter.
  const afterScheme = trimmed.slice('mailto:'.length)
  const qIdx = afterScheme.indexOf('?')
  const pathPart = qIdx === -1 ? afterScheme : afterScheme.slice(0, qIdx)
  const queryPart = qIdx === -1 ? '' : afterScheme.slice(qIdx + 1)

  const result: ParsedMailto = {}
  const to = parseAddressList(decode(pathPart))

  let subject: string | undefined
  let bodyText: string | undefined
  const cc: EmailAddress[] = []
  const bcc: EmailAddress[] = []
  const extraTo: EmailAddress[] = []

  if (queryPart) {
    for (const pair of queryPart.split('&')) {
      if (!pair) continue
      const eq = pair.indexOf('=')
      const key = decode(eq === -1 ? pair : pair.slice(0, eq)).toLowerCase()
      const val = decode(eq === -1 ? '' : pair.slice(eq + 1))
      switch (key) {
        case 'to':
          extraTo.push(...parseAddressList(val))
          break
        case 'cc':
          cc.push(...parseAddressList(val))
          break
        case 'bcc':
          bcc.push(...parseAddressList(val))
          break
        case 'subject':
          subject = val
          break
        case 'body':
          bodyText = val
          break
        default:
          break
      }
    }
  }

  const allTo = [...to, ...extraTo]
  if (allTo.length > 0) result.to = allTo
  if (cc.length > 0) result.cc = cc
  if (bcc.length > 0) result.bcc = bcc
  if (subject !== undefined) result.subject = subject
  if (bodyText !== undefined) result.bodyText = bodyText
  return result
}

/** `mailto:` uses `+` literally (unlike form-encoding); only percent-escapes are decoded. */
function decode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** Split a comma-separated address list into EmailAddress records, dropping empties. */
function parseAddressList(s: string): EmailAddress[] {
  return s
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a.length > 0)
    .map((email) => ({ email }))
}
