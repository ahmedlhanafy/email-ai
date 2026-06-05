import { useEffect, useMemo, useRef, useState } from 'react'
import { sanitizeEmailHtml } from './emailHtml'

interface EmailBodyProps {
  /** Sanitized-then-rendered HTML body, when present. */
  bodyHtml: string | null
  /** Plain-text fallback (rendered pre-wrapped) when there is no HTML. */
  bodyText: string
}

/**
 * Document scaffold injected into the iframe so the email styles itself sanely. The frame runs with
 * sandbox="allow-same-origin" but NOT allow-scripts, so email-authored JS never executes (sandbox
 * blocks it, and DOMPurify strips it for defense-in-depth). Same-origin is granted only so the host
 * can read the document to size the frame — with scripts disabled the email can't exploit that.
 */
function buildSrcDoc(innerHtml: string): string {
  return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid: blob: https:; style-src 'unsafe-inline'; font-src data:" />
<base target="_blank" />
<style>
  /* Email HTML is third-party and carries its own colors; we render it on a fixed light surface in
     BOTH app themes (auto-inverting arbitrary sender markup is unsafe/unreadable). The host wraps
     this iframe in a bordered card so it reads as a distinct "page" in either theme. */
  html{ margin:0; padding:0; background:#ffffff; }
  body{
    margin:0; padding:18px 20px;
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
 * sandboxed <iframe srcdoc> with sandbox="allow-same-origin" but NOT allow-scripts — sender JS can
 * never run, while the host stays able to read the same-origin document to auto-size the frame.
 * Remote images load by default (sanitized markup, confined to the sandboxed iframe). The iframe
 * grows to its full content height (no inner scrollbar) so the reading pane scrolls as one surface.
 * Falls back to pre-wrapped text when no HTML exists.
 */
export function EmailBody({ bodyHtml, bodyText }: EmailBodyProps): JSX.Element {
  const [height, setHeight] = useState(40)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  // Remote images always load — they're sanitized and confined to the sandboxed iframe.
  const sanitized = useMemo(() => {
    if (bodyHtml == null || bodyHtml.trim() === '') return null
    return sanitizeEmailHtml(bodyHtml, true)
  }, [bodyHtml])

  const srcDoc = useMemo(() => (sanitized ? buildSrcDoc(sanitized.html) : null), [sanitized])

  // Auto-size to content. Because the frame is same-origin (without allow-scripts) we can read its
  // document directly: measure on load, then observe the body so late reflow — web fonts, or images
  // the user opts into — keeps the frame tall enough that nothing clips.
  useEffect(() => {
    if (srcDoc == null) return
    const iframe = iframeRef.current
    if (!iframe) return
    let ro: ResizeObserver | undefined
    let cancelled = false

    const measure = (): void => {
      if (cancelled) return
      const doc = iframe.contentDocument
      if (!doc?.body) return
      const h = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight)
      if (h > 0) setHeight(h + 8)
    }

    const onLoad = (): void => {
      measure()
      const body = iframe.contentDocument?.body
      if (body) {
        ro = new ResizeObserver(measure)
        ro.observe(body)
      }
      // Absorb a late first paint even if the observer misses it.
      window.setTimeout(measure, 120)
      window.setTimeout(measure, 400)
    }

    iframe.addEventListener('load', onLoad)
    if (iframe.contentDocument?.readyState === 'complete') onLoad()
    return () => {
      cancelled = true
      ro?.disconnect()
      iframe.removeEventListener('load', onLoad)
    }
  }, [srcDoc])

  if (srcDoc != null && sanitized != null) {
    return (
      <div className="d-html">
        <iframe
          ref={iframeRef}
          className="d-html-frame"
          title="Email content"
          sandbox="allow-same-origin"
          srcDoc={srcDoc}
          style={{ height }}
        />
      </div>
    )
  }

  // Plain-text fallback: preserve whitespace/newlines.
  return <div className="d-body d-body-text">{bodyText}</div>
}
