import { useEffect, useId, useRef, useState } from 'react'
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
  align = 'left',
  menuId
}: {
  onPick: (untilMs: number) => void
  onClose: () => void
  align?: 'left' | 'right'
  menuId?: string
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

  // Move focus into the first menuitem and let Arrow/Home/End cycle items (WAI-ARIA menu pattern).
  useEffect(() => {
    const items = ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    items?.[0]?.focus()
  }, [])

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = Array.from(
      ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []
    )
    if (items.length === 0) return
    const active = document.activeElement as HTMLElement | null
    const idx = items.findIndex((el) => el === active)
    let target = idx
    if (e.key === 'ArrowDown') target = idx < 0 ? 0 : (idx + 1) % items.length
    else if (e.key === 'ArrowUp') target = idx <= 0 ? items.length - 1 : idx - 1
    else if (e.key === 'Home') target = 0
    else if (e.key === 'End') target = items.length - 1
    e.preventDefault()
    items[target].focus()
  }

  const pick = (untilMs: number): void => {
    onPick(untilMs)
    onClose()
  }

  return (
    <div
      ref={ref}
      id={menuId}
      role="menu"
      aria-label="Snooze until"
      className={'snooze-menu ' + align}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      {SNOOZE_PRESETS.map((p) => {
        const at = p.at(new Date())
        return (
          <button
            key={p.key}
            type="button"
            role="menuitem"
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
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  const close = (): void => {
    setOpen(false)
    // Return focus to the trigger so the user lands somewhere predictable after Escape / outside click.
    btnRef.current?.focus()
  }

  return (
    <span className="snooze-wrap" style={{ position: 'relative' }}>
      <button
        ref={btnRef}
        type="button"
        className={className ?? 'btn-reset'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label === 'Snooze' ? 'Snooze conversation' : undefined}
        onClick={(e: React.MouseEvent) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
      >
        {label}
      </button>
      {open ? (
        <SnoozeMenu menuId={menuId} align={align} onPick={onPick} onClose={close} />
      ) : null}
    </span>
  )
}
