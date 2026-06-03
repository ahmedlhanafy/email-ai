import { useEffect, useRef, useState } from 'react'
import { SNOOZE_PRESETS, fmtWhen, promptCustomSnooze } from './snooze'

/**
 * A small popover of snooze presets. Calls `onPick(untilMs)` with the absolute epoch (computed in
 * LOCAL time at click moment) and closes. "Custom…" opens a prompt for an explicit datetime.
 *
 * Render this conditionally next to an anchor button; it positions itself absolutely below the
 * anchor's relatively-positioned wrapper. Closes on outside click / Escape.
 */
export function SnoozeMenu({
  onPick,
  onClose,
  align = 'left'
}: {
  onPick: (untilMs: number) => void
  onClose: () => void
  align?: 'left' | 'right'
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    // Defer doc listener so the opening click doesn't immediately close it.
    const id = window.setTimeout(() => document.addEventListener('mousedown', onDoc), 0)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])

  const pick = (untilMs: number): void => {
    onPick(untilMs)
    onClose()
  }

  return (
    <div ref={ref} className={'snooze-menu ' + align} onClick={(e) => e.stopPropagation()}>
      {SNOOZE_PRESETS.map((p) => {
        const at = p.at(new Date())
        return (
          <button
            key={p.key}
            type="button"
            className="snooze-opt"
            onClick={() => {
              const when = p.key === 'custom' ? promptCustomSnooze() : at
              if (when != null) pick(when)
              else if (p.key !== 'custom') onClose()
            }}
          >
            <span className="so-label">{p.label}</span>
            {at != null ? <span className="so-when">{fmtWhen(at)}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Stateful wrapper: a "Snooze" trigger button + its popover. The trigger is always a real <button>
 * (keyboard-operable, aria-haspopup/expanded). `as` is retained for call-site compatibility but no
 * longer changes the element — callers that passed a className get it; bare ones get `btn-reset` so
 * the button inherits the surrounding text-control styling.
 */
export function SnoozeButton({
  onPick,
  className,
  label = 'Snooze',
  align = 'left'
}: {
  onPick: (untilMs: number) => void
  className?: string
  label?: string
  align?: 'left' | 'right'
  as?: 'span' | 'button'
}): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <span className="snooze-wrap" style={{ position: 'relative' }}>
      <button
        type="button"
        className={className ?? 'btn-reset'}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e: React.MouseEvent) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
      >
        {label}
      </button>
      {open ? <SnoozeMenu align={align} onPick={onPick} onClose={() => setOpen(false)} /> : null}
    </span>
  )
}
