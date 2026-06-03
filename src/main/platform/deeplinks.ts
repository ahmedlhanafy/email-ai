import { app } from 'electron'
import type { Logger } from '../core/logger'
import { parseMailto, type ParsedMailto } from './mailto'

/** Delivers a parsed mailto: to the renderer (focusing/recreating the window, deferring if needed). */
export type MailtoHandler = (parsed: ParsedMailto) => void

/**
 * Register this app as the OS handler for `mailto:` links and route clicked links to `onMailto`.
 *
 *  - macOS delivers links via the 'open-url' event (even argv on cold start goes through there).
 *  - Windows/Linux deliver them as a process argument: on a cold start it's in `process.argv`; on a
 *    warm start (second launch) it arrives via the 'second-instance' event's argv. Wiring of the
 *    'second-instance' event lives in index.ts (which owns the single-instance lock) and should call
 *    `extractMailtoFromArgv` + `onMailto` for the warm-start case.
 *
 * Returns nothing; the handler owns window focus/recreate + deferral until the renderer is live.
 */
export function registerMailtoProtocol(onMailto: MailtoHandler, log: Logger): void {
  try {
    app.setAsDefaultProtocolClient('mailto')
  } catch (e) {
    log.warn('setAsDefaultProtocolClient(mailto) failed', e)
  }

  app.on('open-url', (event, url) => {
    event.preventDefault()
    const parsed = parseMailto(url)
    if (parsed) onMailto(parsed)
  })

  // Cold-start on Windows/Linux: a mailto: arg may already be in argv when the app launches.
  const fromArgv = extractMailtoFromArgv(process.argv)
  if (fromArgv) {
    // Defer to the next tick so the caller has finished wiring the window before we route.
    setImmediate(() => onMailto(fromArgv))
  }
}

/**
 * Find the first `mailto:` URL in a process argv array and parse it (Windows/Linux deep-link path).
 * Returns null when there's no mailto: argument.
 */
export function extractMailtoFromArgv(argv: readonly string[]): ParsedMailto | null {
  for (const arg of argv) {
    if (/^mailto:/i.test(arg)) {
      const parsed = parseMailto(arg)
      if (parsed) return parsed
    }
  }
  return null
}
