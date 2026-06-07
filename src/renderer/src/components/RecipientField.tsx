import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react'
import { useStore } from '../store'
import type { ContactSuggestion } from '@shared/ipc/contract'
import type { AccountId } from '@shared/domain/ids'

const rowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  borderBottom: '1px solid var(--line-soft)',
  padding: '10px 0',
  position: 'relative'
}

const labelStyle: React.CSSProperties = {
  flex: '0 0 64px',
  fontSize: 11,
  letterSpacing: '.1em',
  textTransform: 'uppercase',
  color: 'var(--gray-2)'
}

const fieldInput: React.CSSProperties = {
  flex: 1,
  border: 'none',
  outline: 'none',
  background: 'transparent',
  fontFamily: 'var(--sans)',
  fontSize: 13.5,
  color: 'var(--ink)'
}

const dropdownStyle: React.CSSProperties = {
  position: 'absolute',
  top: '100%',
  left: 76,
  right: 0,
  zIndex: 95,
  marginTop: 2,
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 10,
  boxShadow: 'var(--drawer-shadow)',
  overflow: 'hidden',
  maxHeight: 264,
  overflowY: 'auto'
}

const optionStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  gap: 8,
  padding: '8px 12px',
  cursor: 'pointer',
  fontFamily: 'var(--sans)',
  fontSize: 13
}

export interface RecipientFieldProps {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  accountId?: AccountId
  autoFocus?: boolean
  right?: React.ReactNode
}

/** Format a suggestion into a single token: `Name <email>` or just `email`. */
function formatToken(s: ContactSuggestion): string {
  const name = s.name?.trim()
  return name ? `${name} <${s.email}>` : s.email
}

/** Split a comma-separated address string into [committed prefix, current token]. */
function splitTokens(value: string): { prefix: string; token: string } {
  const lastComma = value.lastIndexOf(',')
  if (lastComma < 0) return { prefix: '', token: value }
  return { prefix: value.slice(0, lastComma + 1), token: value.slice(lastComma + 1) }
}

export const RecipientField = forwardRef<HTMLInputElement, RecipientFieldProps>(function RecipientField(
  { label, value, onChange, placeholder, accountId, autoFocus, right }: RecipientFieldProps,
  externalRef
): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null)
  // Expose the underlying input to a forwarded ref so parents can focus / measure / etc.
  useImperativeHandle(externalRef, () => inputRef.current as HTMLInputElement, [])
  const containerRef = useRef<HTMLDivElement>(null)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Guards against stale async results clobbering a newer query.
  const queryIdRef = useRef(0)

  const [open, setOpen] = useState(false)
  const [suggestions, setSuggestions] = useState<ContactSuggestion[]>([])
  const [highlight, setHighlight] = useState(0)
  const baseId = useId()
  const inputId = `${baseId}-input`
  const listboxId = `${baseId}-listbox`
  const optionId = (i: number): string => `${baseId}-opt-${i}`

  // Debounced contact search on the current (last) token.
  useEffect(() => {
    const { token } = splitTokens(value)
    const trimmed = token.trim()
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (trimmed.length < 1) {
      setOpen(false)
      setSuggestions([])
      return
    }
    const id = ++queryIdRef.current
    debounceRef.current = setTimeout(() => {
      const search = useStore.getState().searchContacts
      void search(trimmed, accountId ? [accountId] : undefined).then((res) => {
        // Drop results from a superseded query.
        if (id !== queryIdRef.current) return
        setSuggestions(res)
        setHighlight(0)
        setOpen(res.length > 0)
      })
    }, 150)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [value, accountId])

  // Close the dropdown on outside clicks.
  useEffect(() => {
    if (!open) return
    const onDocMouseDown = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [open])

  const select = (s: ContactSuggestion): void => {
    const { prefix } = splitTokens(value)
    const next = `${prefix}${formatToken(s)}, `
    onChange(next)
    setOpen(false)
    setSuggestions([])
    // Refocus the input so the user can keep typing the next recipient.
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!open || suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => (h + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => (h - 1 + suggestions.length) % suggestions.length)
    } else if (e.key === 'Enter') {
      const s = suggestions[highlight]
      if (s) {
        e.preventDefault()
        select(s)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    }
  }

  const activeId = open && suggestions.length > 0 ? optionId(highlight) : undefined

  return (
    <div style={rowStyle} ref={containerRef}>
      <label htmlFor={inputId} style={labelStyle}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        style={fieldInput}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-activedescendant={activeId}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => {
          if (suggestions.length > 0) setOpen(true)
        }}
      />
      {right}
      {open && suggestions.length > 0 ? (
        <div
          id={listboxId}
          style={dropdownStyle}
          role="listbox"
          aria-label={`${label} suggestions`}
        >
          {suggestions.map((s, i) => (
            <div
              key={s.email}
              id={optionId(i)}
              role="option"
              aria-selected={i === highlight}
              style={{
                ...optionStyle,
                background: i === highlight ? 'var(--hover, rgba(0,0,0,0.05))' : 'transparent'
              }}
              onMouseEnter={() => setHighlight(i)}
              // Use mousedown so selection fires before the input blurs.
              onMouseDown={(e) => {
                e.preventDefault()
                select(s)
              }}
            >
              {s.name ? (
                <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{s.name}</span>
              ) : null}
              <span style={{ color: 'var(--gray-1)', fontSize: 12.5 }}>{s.email}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
})
