import { useEffect, useRef } from 'react'

const SCRIM_STYLE: React.CSSProperties = { zIndex: 90 }

const CARD_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  width: 460,
  maxWidth: 'calc(100% - 48px)',
  maxHeight: 'calc(100% - 64px)',
  overflowY: 'auto',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 14,
  boxShadow: '0 28px 80px rgba(0,0,0,.28)',
  padding: '26px 28px',
  zIndex: 91
}

const TITLE_STYLE: React.CSSProperties = {
  fontFamily: 'var(--serif)',
  fontSize: 21,
  fontWeight: 500,
  marginBottom: 16
}

const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'

/**
 * Accessible modal shell shared by the Settings / Shortcuts / Nudges overlays. Provides:
 *   - role="dialog" + aria-modal + aria-label (the title) so screen readers announce it as a dialog,
 *   - a focus trap (Tab/Shift+Tab cycle within the card; focus is moved into the card on mount and
 *     restored to the previously-focused element on close),
 *   - Escape-to-close (stops propagation so it doesn't also trigger the app-wide Esc cascade),
 *   - a clickable scrim backdrop that closes on outside click.
 * The `title` is rendered as the dialog heading and used as its accessible name. Callers pass the
 * body content and an `onClose`; a "Close" button is rendered at the foot.
 */
export function ModalCard({
  title,
  onClose,
  children,
  width
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  width?: number
}): JSX.Element {
  const cardRef = useRef<HTMLDivElement>(null)
  const titleId = useRef(`modal-title-${Math.random().toString(36).slice(2)}`).current

  useEffect(() => {
    const prevActive = document.activeElement as HTMLElement | null
    // Move focus into the dialog (first focusable, else the card itself).
    const card = cardRef.current
    const first = card?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? card)?.focus()
    return () => {
      // Restore focus to whatever was focused before the dialog opened.
      if (prevActive && document.contains(prevActive)) prevActive.focus()
    }
  }, [])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      // Stop the native event too, so the app-wide window-level Esc cascade in App.tsx doesn't also
      // fire (it would otherwise close the next layer down after we've already closed this dialog).
      e.stopPropagation()
      e.nativeEvent.stopImmediatePropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab') return
    const card = cardRef.current
    if (!card) return
    const items = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    )
    if (items.length === 0) return
    const firstEl = items[0]
    const lastEl = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && active === firstEl) {
      e.preventDefault()
      lastEl.focus()
    } else if (!e.shiftKey && active === lastEl) {
      e.preventDefault()
      firstEl.focus()
    }
  }

  return (
    <>
      <div className="scrim show" style={SCRIM_STYLE} onClick={onClose}></div>
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={width ? { ...CARD_STYLE, width } : CARD_STYLE}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} style={TITLE_STYLE}>
          {title}
        </h2>
        {children}
        <button type="button" className="btn-reset" style={CLOSE_STYLE} onClick={onClose}>
          Close
        </button>
      </div>
    </>
  )
}

const CLOSE_STYLE: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 12.5,
  color: 'var(--gray-1)',
  marginTop: 22,
  display: 'inline-block'
}
