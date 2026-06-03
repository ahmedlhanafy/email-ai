import { useEffect, useMemo, useRef, useState } from 'react'
import { sanitizeEmailHtml } from './emailHtml'

interface EmailBodyProps {
  /** Sanitized-then-rendered HTML body, when present. */
  bodyHtml: string | null
  /** Plain-text fallback (rendered pre-wrapped) when there is no HTML. */
  bodyText: string
  /** Stable id so remote-image opt-in is scoped per-message. */
  messageId: string
}

/** Document scaffold injected into the sandboxed iframe so the email styles itself sanely. */
function buildSrcDoc(innerHtml: string): string {
  return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid: blob:; style-src 'unsafe-inline'; font-src data:" />
<base target="_blank" />
<style>
  /* Email HTML is third-party and carries its own colors; we render it on a fixed light surface in
     BOTH app themes (auto-inverting arbitrary sender markup is unsafe/unreadable). The host wraps
     this iframe in a bordered card so it reads as a distinct "page" in dark mode. */
  html,body{ margin:0; padding:0; background:#ffffff; }
  body{
    font-family:'Newsreader', Georgia, serif;
    font-size:16px; line-height:1.62; color:#1a1a1a;
    word-wrap:break-word; overflow-wrap:break-word;
  }
  img,video{ max-width:100%; height:auto; }
  table{ max-width:100%; }
  a{ color:#1a1a1a; }
</style></head><body>${innerHtml}</body></html>`
}

/**
 * Renders an email body with reading fidelity: HTML goes through DOMPurify and is shown in a
 * sandboxed <iframe srcdoc> (no allow-scripts, no allow-same-origin) so it cannot run JS or
 * read app state. Remote images are blocked by default with a per-message opt-in banner. The
 * iframe auto-sizes to its content height. Falls back to pre-wrapped text when no HTML exists.
 */
export function EmailBody({ bodyHtml, bodyText, messageId }: EmailBodyProps): JSX.Element {
  const [loadRemote, setLoadRemote] = useState(false)
  const [height, setHeight] = useState(120)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  // Reset the per-message opt-in whenever we switch messages.
  useEffect(() => {
    setLoadRemote(false)
  }, [messageId])

  const sanitized = useMemo(() => {
    if (bodyHtml == null || bodyHtml.trim() === '') return null
    return sanitizeEmailHtml(bodyHtml, loadRemote)
  }, [bodyHtml, loadRemote])

  const srcDoc = useMemo(
    () => (sanitized ? buildSrcDoc(sanitized.html) : null),
    [sanitized]
  )

  // Auto-size the iframe to its content. We poll briefly after load to catch late layout
  // (web fonts / images) since we cannot attach listeners across the sandbox boundary cleanly.
  useEffect(() => {
    if (srcDoc == null) return
    const iframe = iframeRef.current
    if (!iframe) return
    let cancelled = false
    let timer: number | undefined

    const measure = (): void => {
      if (cancelled) return
      const doc = iframe.contentDocument
      if (doc?.body) {
        const h = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight)
        if (h > 0) setHeight(h + 8)
      }
    }

    const onLoad = (): void => {
      measure()
      // Re-measure a few times to absorb async content reflow.
      let n = 0
      const tick = (): void => {
        measure()
        if (++n < 8 && !cancelled) timer = window.setTimeout(tick, 150)
      }
      timer = window.setTimeout(tick, 100)
    }

    iframe.addEventListener('load', onLoad)
    // srcdoc may already be loaded synchronously in some engines.
    if (iframe.contentDocument?.readyState === 'complete') onLoad()
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
      iframe.removeEventListener('load', onLoad)
    }
  }, [srcDoc])

  if (srcDoc != null && sanitized != null) {
    return (
      <div className="d-html">
        {sanitized.hadRemote && !loadRemote ? (
          <div className="d-remote-banner">
            <span>Remote images are blocked to protect your privacy.</span>
            <button type="button" onClick={() => setLoadRemote(true)}>
              Load remote images
            </button>
          </div>
        ) : null}
        <iframe
          ref={iframeRef}
          className="d-html-frame"
          title="Email content"
          sandbox=""
          srcDoc={srcDoc}
          style={{ height }}
        />
      </div>
    )
  }

  // Plain-text fallback: preserve whitespace/newlines.
  return <div className="d-body d-body-text">{bodyText}</div>
}
