import { INBOX_MAX_WIDTH, INBOX_MIN_WIDTH, useStore } from '../store'

/** Drag divider between the inbox list and the details pane; resizes + persists the inbox width. */
export function ResizeHandle(): JSX.Element {
  const inboxWidth = useStore((s) => s.inboxWidth)
  const setInboxWidth = useStore((s) => s.setInboxWidth)

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const panes = e.currentTarget.parentElement
    if (!panes) return
    const panesLeft = panes.getBoundingClientRect().left
    document.body.classList.add('resizing')

    const onMove = (ev: MouseEvent): void => {
      setInboxWidth(ev.clientX - panesLeft)
    }
    const onUp = (): void => {
      document.body.classList.remove('resizing')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // Arrow keys nudge by 16px; Shift+Arrow snaps by 64px; Home/End jump to min/max.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setInboxWidth(inboxWidth - step)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setInboxWidth(inboxWidth + step)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setInboxWidth(INBOX_MIN_WIDTH)
    } else if (e.key === 'End') {
      e.preventDefault()
      setInboxWidth(INBOX_MAX_WIDTH)
    }
  }

  return (
    <div
      className="resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize inbox list"
      aria-valuenow={Math.round(inboxWidth)}
      aria-valuemin={INBOX_MIN_WIDTH}
      aria-valuemax={INBOX_MAX_WIDTH}
      tabIndex={0}
      onMouseDown={onMouseDown}
      onKeyDown={onKeyDown}
    />
  )
}
