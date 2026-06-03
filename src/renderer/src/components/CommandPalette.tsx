import { useEffect, useRef, useState } from 'react'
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
  const sendChat = useStore((s) => s.sendChat)
  const setCompanion = useStore((s) => s.setCompanion)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResultItem[]>([])
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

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
    void sendChat(q)
    setCompanion(true)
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

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((i) => (rows.length ? (i + 1) % rows.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0))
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
      <div className="cmdk" role="dialog" aria-label="Command palette">
        <div className="cmdk-in">
          <span className="lead">⌘K</span>
          <input
            ref={inputRef}
            type="text"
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

        <div className="cmdk-body">
          {q ? (
            <>
              {results.length > 0 ? (
                <div className="cmdk-grp">
                  <div className="gh">Mail</div>
                  {results.map((item) => {
                    const i = nextIdx()
                    const m = item.message
                    const aiLabel = m.labels.find((l) => l.source === 'ai')?.name
                    return (
                      <div
                        key={m.id}
                        className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                        onMouseMove={() => setSel(i)}
                        onClick={() => {
                          void openThreadAndSurface(m.threadId)
                          close()
                        }}
                      >
                        <span className="ic">✉</span>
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
              ) : null}
              <div className="cmdk-grp">
                <div className="gh">Ask</div>
                {(() => {
                  const i = nextIdx()
                  return (
                    <div
                      className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                      onMouseMove={() => setSel(i)}
                      onClick={() => ask(q)}
                    >
                      <span className="ic">↗</span>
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
              <div className="cmdk-grp">
                <div className="gh">Try asking</div>
                {SUGGESTIONS.map((s) => {
                  const i = nextIdx()
                  return (
                    <div
                      key={s}
                      className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                      onMouseMove={() => setSel(i)}
                      onClick={() => ask(s)}
                    >
                      <span className="ic">↗</span>
                      <div className="main">
                        <div className="t">{s}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
              <div className="cmdk-grp">
                <div className="gh">Go to</div>
                {[
                  { t: 'Inbox', value: null as string | null },
                  { t: 'Receipts', value: 'Receipt' },
                  { t: 'Action needed', value: 'Action needed' }
                ].map((nav) => {
                  const i = nextIdx()
                  return (
                    <div
                      key={nav.t}
                      className={'cmdk-row' + (i === clampedSel ? ' sel' : '')}
                      onMouseMove={() => setSel(i)}
                      onClick={() => {
                        setActiveLabel(nav.value)
                        close()
                      }}
                    >
                      <span className="ic">›</span>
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

        <div className="cmdk-foot">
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
