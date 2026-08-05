import { useEffect, useId, useRef, useState } from 'react'
import { useStore } from '../store'
import { invoke } from '../ipc/client'
import type { SearchResultItem } from '@shared/domain/search'

type Row = { run: () => void }

const SUGGESTIONS = [
  'What’s awaiting my reply?',
  'How much did I spend this month?',
  'What’s on Friday?'
]

export function CommandPalette(): JSX.Element | null {
  const cmdkOpen = useStore((s) => s.cmdkOpen)
  const setCmdk = useStore((s) => s.setCmdk)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const runAgent = useStore((s) => s.runAgent)
  const setCompanion = useStore((s) => s.setCompanion)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultItem[]>([])
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const baseId = useId()
  const listboxId = `${baseId}-listbox`
  const optionId = (i: number): string => `${baseId}-opt-${i}`

  useEffect(() => {
    if (cmdkOpen) {
      setQuery('')
      setResults([])
      setSel(0)
      inputRef.current?.focus()
    }
  }, [cmdkOpen])

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults([])
      return
    }
    const handle = setTimeout(() => {
      void invoke('search:query', { query: q, limit: 6 })
        .then((r) => setResults(r.items))
        .catch(() => setResults([]))
    }, 120)
    return () => clearTimeout(handle)
  }, [query])

  if (!cmdkOpen) return null

  const close = (): void => setCmdk(false)
  const ask = (q: string): void => {
    setCompanion(true)
    void runAgent(q)
    close()
  }

  // Build flat selectable rows in render order.
  const rows: Row[] = []
  const q = query.trim()

  if (q) {
    for (const item of results) {
      rows.push({
        run: () => {
          void openThreadAndSurface(item.message.threadId)
          close()
        }
      })
    }
    rows.push({ run: () => ask(q) })
  } else {
    for (const s of SUGGESTIONS) {
      rows.push({ run: () => ask(s) })
    }
    rows.push({ run: () => { setActiveLabel(null); close() } })
    rows.push({ run: () => { setActiveLabel('Receipt'); close() } })
    rows.push({ run: () => { setActiveLabel('Action needed'); close() } })
  }

  const clampedSel = rows.length ? Math.min(sel, rows.length - 1) : 0
  const activeId = rows.length ? optionId(clampedSel) : undefined

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((i) => (rows.length ? (i + 1) % rows.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setSel(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setSel(rows.length ? rows.length - 1 : 0)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      rows[clampedSel]?.run()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }

  let idx = 0
  const nextIdx = (): number => idx++

  return (
    <div className="cmdk-scrim show" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
      <div
        className="cmdk"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="cmdk-in">
          <span className="lead" aria-hidden="true">⌘K</span>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            aria-label="Search your mail or ask the companion"
            placeholder="Search your mail, or ask anything…"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSel(0)
            }}
            onKeyDown={onKeyDown}
          />
        </div>

        <div
          className="cmdk-body"
          role="listbox"
          id={listboxId}
          aria-label={q ? 'Search results' : 'Suggestions'}
        >
          {q ? (
            <>
              {results.length > 0 ? (
                <div className="cmdk-grp" role="group" aria-label="Mail">
                  <div className="gh" aria-hidden="true">Mail</div>
                  {results.map((item) => {
                    const i = nextIdx()
                    const m = item.message
                    const aiLabel = m.labels.find((l) => l.source === 'ai')?.name
                    const label = `${m.from.name || m.from.email}, ${m.subject || 'no subject'}`
                    return (
                      <div
                        key={m.id}
                        id={optionId(i)}
                        role="option"
                        aria-selected={i === clampedSel}
                        aria-label={label}
                        className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                        onMouseMove={() => setSel(i)}
                        onClick={() => {
                          void openThreadAndSurface(m.threadId)
                          close()
                        }}
                      >
                        <div className="main">
                          <div className="t">
                            <b>{m.from.name || m.from.email}</b> — {m.subject || '(no subject)'}
                          </div>
                          <div className="s">{m.snippet}</div>
                        </div>
                        {aiLabel ? <span className="tag">{aiLabel}</span> : null}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="cmdk-grp" role="status" aria-live="polite">
                  <div className="gh">No mail matches</div>
                </div>
              )}
              <div className="cmdk-grp" role="group" aria-label="Ask">
                <div className="gh" aria-hidden="true">Ask</div>
                {(() => {
                  const i = nextIdx()
                  return (
                    <div
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === clampedSel}
                      className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                      onMouseMove={() => setSel(i)}
                      onClick={() => ask(q)}
                    >
                      <div className="main">
                        <div className="t">Ask the companion about “{q}”</div>
                      </div>
                    </div>
                  )
                })()}
              </div>
            </>
          ) : (
            <>
              <div className="cmdk-grp" role="group" aria-label="Try asking">
                <div className="gh" aria-hidden="true">Try asking</div>
                {SUGGESTIONS.map((s) => {
                  const i = nextIdx()
                  return (
                    <div
                      key={s}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === clampedSel}
                      className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                      onMouseMove={() => setSel(i)}
                      onClick={() => ask(s)}
                    >
                      <div className="main">
                        <div className="t">{s}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="cmdk-grp" role="group" aria-label="Go to">
                <div className="gh" aria-hidden="true">Go to</div>
                {[
                  { t: 'Inbox', value: null as string | null },
                  { t: 'Receipts', value: 'Receipt' },
                  { t: 'Action needed', value: 'Action needed' }
                ].map((nav) => {
                  const i = nextIdx()
                  return (
                    <div
                      key={nav.t}
                      id={optionId(i)}
                      role="option"
                      aria-selected={i === clampedSel}
                      className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                      onMouseMove={() => setSel(i)}
                      onClick={() => {
                        setActiveLabel(nav.value)
                        close()
                      }}
                    >
                      <div className="main">
                        <div className="t">{nav.t}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>

        <div className="cmdk-foot" aria-hidden="true">
          <span>
            <kbd>↑↓</kbd>navigate
          </span>
          <span>
            <kbd>↵</kbd>open
          </span>
          <span>
            <kbd>esc</kbd>close
          </span>
        </div>
      </div>
    </div>
  )
}
