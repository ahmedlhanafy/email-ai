import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { DevStatusPanel } from './DevStatusPanel'

/** id of the header search input so the global `/` shortcut can focus it. */
export const SEARCH_INPUT_ID = 'header-search-input'

export function TitleBar(): JSX.Element {
  const companionOpen = useStore((s) => s.companionOpen)
  const setCompanion = useStore((s) => s.setCompanion)
  const nudges = useStore((s) => s.nudges)
  const setNudges = useStore((s) => s.setNudges)
  const setSidebar = useStore((s) => s.setSidebar)
  const setCmdk = useStore((s) => s.setCmdk)
  const runSearch = useStore((s) => s.runSearch)
  const clearSearch = useStore((s) => s.clearSearch)
  const searchActive = useStore((s) => s.search.active)
  const briefMode = useStore((s) => s.briefMode)
  const setBriefMode = useStore((s) => s.setBriefMode)
  const view = useStore((s) => s.view)
  // DEV-ONLY background-process status menu.
  const devStatus = useStore((s) => s.devStatus)
  const devPanelOpen = useStore((s) => s.devPanelOpen)
  const setDevPanel = useStore((s) => s.setDevPanel)

  // Local input value (debounced into runSearch). Kept in sync when the store clears the search
  // (e.g. folder switch, opening a result, Esc) so the field empties with the view.
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!searchActive) setValue('')
  }, [searchActive])

  // Debounce search-as-you-type (~200ms). A blank value collapses the search view.
  useEffect(() => {
    const q = value
    const handle = setTimeout(() => {
      if (q.trim()) void runSearch(q)
      else clearSearch()
    }, 200)
    return () => clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const weekday = new Date().toLocaleDateString(undefined, { weekday: 'short' })

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      // Esc clears the search and returns focus to the body (→ back to inbox).
      e.preventDefault()
      e.stopPropagation()
      setValue('')
      clearSearch()
      inputRef.current?.blur()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (value.trim()) void runSearch(value)
    }
  }

  return (
    <div className="titlebar">
      <div className="tb-left">
        <button
          type="button"
          className="btn-reset menu-btn"
          title="Menu"
          aria-label="Open menu"
          onClick={() => setSidebar(true)}
        >
          <span></span>
          <span></span>
          <span></span>
        </button>
        {view === 'mail' && !searchActive ? (
          <div className="tb-segmented" role="group" aria-label="View mode">
            <button
              type="button"
              className={'btn-reset' + (briefMode ? ' active' : '')}
              aria-pressed={briefMode}
              onClick={() => setBriefMode(true)}
            >
              Focus
            </button>
            <button
              type="button"
              className={'btn-reset' + (!briefMode ? ' active' : '')}
              aria-pressed={!briefMode}
              onClick={() => setBriefMode(false)}
            >
              List
            </button>
          </div>
        ) : null}
      </div>
      <div className={'tb-search' + (searchActive ? ' active' : '')}>
        <span className="tb-search-ic">Search</span>
        <input
          id={SEARCH_INPUT_ID}
          ref={inputRef}
          type="text"
          className="tb-search-input"
          placeholder="Search your mail…"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {value ? (
          <button
            type="button"
            className="tb-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setValue('')
              clearSearch()
              inputRef.current?.focus()
            }}
          >
            ×
          </button>
        ) : (
          <button
            type="button"
            className="btn-reset"
            onClick={() => setCmdk(true)}
            title="Command palette"
            aria-label="Open command palette"
          >
            <kbd>⌘K</kbd>
          </button>
        )}
      </div>
      <div className="tb-right">
        <button
          type="button"
          className="btn-reset tb-nudge"
          aria-label="Open nudges"
          onClick={() => setNudges(true)}
        >
          Nudges
          {nudges.length > 0 ? <span className="ct">{nudges.length}</span> : null}
        </button>
        <button
          type="button"
          className={'btn-reset comp-toggle' + (companionOpen ? '' : ' off')}
          aria-pressed={companionOpen}
          aria-label="Toggle Companion panel"
          onClick={() => setCompanion(!companionOpen)}
        >
          <span className="dot"></span>Companion
        </button>
        {import.meta.env.DEV ? (
          <span className="dev-status-wrap" style={{ position: 'relative' }}>
            <button
              type="button"
              className="btn-reset dev-status-btn"
              aria-haspopup="menu"
              aria-expanded={devPanelOpen}
              aria-label="Background processes (dev)"
              title="Background processes (dev)"
              onClick={() => setDevPanel(!devPanelOpen)}
            >
              <span className={'dev-status-dot ' + (devStatus?.overall ?? 'idle')} />
            </button>
            {devPanelOpen ? <DevStatusPanel onClose={() => setDevPanel(false)} /> : null}
          </span>
        ) : null}
        <span className="tb-day">{weekday}</span>
      </div>
    </div>
  )
}
