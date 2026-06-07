import { useEffect, useMemo, useRef, useState } from 'react'
import { sanitizeEmailHtml } from './emailHtml'
import { splitHtmlQuote, splitTextQuote } from './quotedBody'

/**
 * Reactively tracks the app theme. EmailBody renders into an <iframe srcdoc> (not via CSS vars), so
 * it can't pick up `:root[data-theme="dark"]` from the host stylesheet — it must read the attribute
 * and rebuild srcDoc when it flips. A MutationObserver on <html data-theme> drives that.
 */
function useIsDark(): boolean {
  const read = (): boolean => document.documentElement.dataset.theme === 'dark'
  const [isDark, setIsDark] = useState(read)
  useEffect(() => {
    const root = document.documentElement
    const obs = new MutationObserver(() => setIsDark(read()))
    obs.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    setIsDark(read())
    return () => obs.disconnect()
  }, [])
  return isDark
}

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
function buildSrcDoc(innerHtml: string, isDark: boolean): string {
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
</style>${
    isDark
      ? `<style>
  /* FORCE DARK: user explicitly chose force-dark email bodies. Invert the whole document with a root
     filter, then counter-invert real media so photos/logos/branding stay ~correct. The root filter
     inverts the element's OWN painted background, so we feed the PRE-invert value #e9e9e7 — it lands
     on our dark --paper (#161618) after the flip; base text (#1a1a1a) inverts to light. Branded mail
     may look slightly off — accepted tradeoff. Pure CSS (no scripts in the frame). */
  html{ background:#e9e9e7; filter:invert(1) hue-rotate(180deg); }
  img,video,picture,[style*="background-image"],[background]{ filter:invert(1) hue-rotate(180deg); }
</style>`
      : ''
  }</head><body>${innerHtml}</body></html>`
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
  // Collapsed by default; one expander shared by whichever path renders (HTML or plain text).
  const [expanded, setExpanded] = useState(false)
  const isDark = useIsDark()

  // Remote images always load — they're sanitized and confined to the sandboxed iframe. The split
  // runs on the SANITIZED fragment so detection sees the same markup the iframe will render.
  const parts = useMemo(() => {
    if (bodyHtml == null || bodyHtml.trim() === '') return null
    const s = sanitizeEmailHtml(bodyHtml, true)
    return splitHtmlQuote(s.html)
  }, [bodyHtml])
  const textParts = useMemo(() => splitTextQuote(bodyText), [bodyText])

  const srcDoc = useMemo(() => {
    if (!parts) return null
    const inner = parts.quoted && expanded ? parts.main + parts.quoted : parts.main
    return buildSrcDoc(inner, isDark)
  }, [parts, expanded, isDark])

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

  if (srcDoc != null && parts != null) {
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
        {parts.quoted ? (
          <button
            type="button"
            className="btn-reset d-quote-toggle"
            aria-expanded={expanded}
            aria-label={expanded ? 'Hide quoted text' : 'Show quoted text'}
            onClick={() => setExpanded((v) => !v)}
          >
            <span aria-hidden="true">•••</span>
          </button>
        ) : null}
      </div>
    )
  }

  // Plain-text fallback: preserve whitespace/newlines.
  return (
    <div className="d-body d-body-text">
      {textParts.quoted ? (expanded ? bodyText : textParts.main) : bodyText}
      {textParts.quoted ? (
        <button
          type="button"
          className="btn-reset d-quote-toggle"
          aria-expanded={expanded}
          title={expanded ? 'Hide quoted text' : 'Show quoted text'}
          onClick={() => setExpanded((v) => !v)}
        >
          •••
        </button>
      ) : null}
    </div>
  )
}
