import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export type FilterTab = { label: string; value: string | null }

/**
 * The inbox filter row. Stays on a single line: tabs that don't fit the available width are
 * collapsed into a trailing "More" menu (priority-plus navigation). Widths are measured off a
 * hidden ghost row so the visible row never has to reflow to figure out what fits.
 */
export function FilterBar({
  tabs,
  activeLabel,
  onSelect,
  allSelected,
  onToggleAll
}: {
  tabs: FilterTab[]
  activeLabel: string | null
  onSelect: (value: string | null) => void
  allSelected: boolean
  onToggleAll: () => void
}): JSX.Element {
  const navRef = useRef<HTMLElement>(null)
  const rightRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const moreBtnRef = useRef<HTMLButtonElement>(null)
  const [visibleCount, setVisibleCount] = useState(tabs.length)
  const [menuOpen, setMenuOpen] = useState(false)

  // Recompute how many tabs fit on one line whenever the nav or its right-hand group resizes.
  useLayoutEffect(() => {
    const nav = navRef.current
    const right = rightRef.current
    const measure = measureRef.current
    if (!nav || !right || !measure) return

    const compute = (): void => {
      const items = Array.from(measure.querySelectorAll<HTMLElement>('[data-mw]'))
      const tabWidths = items.filter((el) => el.dataset.mw === 'tab').map((el) => el.offsetWidth)
      const moreWidth = items.find((el) => el.dataset.mw === 'more')?.offsetWidth ?? 0
      const gap = parseFloat(getComputedStyle(nav).columnGap) || 22

      const fitInto = (avail: number): number => {
        let used = 0
        let fit = 0
        for (let i = 0; i < tabWidths.length; i++) {
          used += tabWidths[i] + (i > 0 ? gap : 0)
          if (used <= avail) fit++
          else break
        }
        return fit
      }

      // Width left of the right-hand group (Select all / count) and the gap before it.
      const avail = nav.clientWidth - right.offsetWidth - gap
      const all = fitInto(avail)
      if (all === tabWidths.length) {
        setVisibleCount(tabWidths.length)
        return
      }
      // Some tabs overflow → reserve room for the "More" button, then refit.
      setVisibleCount(Math.max(1, fitInto(avail - moreWidth - gap)))
    }

    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(nav)
    ro.observe(right)
    return () => ro.disconnect()
  }, [tabs, allSelected])

  // Close the More menu on outside click / Escape.
  useEffect(() => {
    if (!menuOpen) return
    const onDoc = (e: MouseEvent): void => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        moreBtnRef.current?.focus()
      }
    }
    const id = window.setTimeout(() => document.addEventListener('mousedown', onDoc), 0)
    document.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // Move focus into the menu on open and let Arrow keys cycle the items (WAI-ARIA menu pattern).
  useEffect(() => {
    if (!menuOpen) return
    const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    items?.[0]?.focus()
  }, [menuOpen])

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []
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

  const visibleTabs = tabs.slice(0, visibleCount)
  const hiddenTabs = tabs.slice(visibleCount)
  const activeHidden = hiddenTabs.some((t) => t.value === activeLabel)

  return (
    <nav className="filterbar" aria-label="Filter conversations" ref={navRef}>
      {visibleTabs.map((t) => (
        <button
          key={t.label}
          type="button"
          className={'btn-reset' + (activeLabel === t.value ? ' active' : '')}
          aria-pressed={activeLabel === t.value}
          onClick={() => onSelect(t.value)}
        >
          {t.label}
        </button>
      ))}

      {hiddenTabs.length > 0 ? (
        <div className="filter-more" ref={moreRef}>
          <button
            ref={moreBtnRef}
            type="button"
            className={'btn-reset filter-more-btn' + (activeHidden ? ' active' : '')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="More filters"
            onClick={() => setMenuOpen((o) => !o)}
          >
            More <span aria-hidden="true">▾</span>
          </button>
          {menuOpen ? (
            <div
              ref={menuRef}
              className="filter-more-menu"
              role="menu"
              aria-label="More filters"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={onMenuKeyDown}
            >
              {hiddenTabs.map((t) => (
                <button
                  key={t.label}
                  type="button"
                  role="menuitemradio"
                  aria-checked={activeLabel === t.value}
                  className={'filter-more-opt' + (activeLabel === t.value ? ' active' : '')}
                  onClick={() => {
                    onSelect(t.value)
                    setMenuOpen(false)
                    moreBtnRef.current?.focus()
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="spacer"></div>

      <div className="filter-right" ref={rightRef}>
        <button type="button" className="btn-reset selectall" onClick={onToggleAll}>
          {allSelected ? 'Clear' : 'Select all'}
        </button>
      </div>

      {/* Hidden ghost row used only to measure intrinsic tab widths. */}
      <div className="filterbar-measure" aria-hidden="true" ref={measureRef}>
        {tabs.map((t) => (
          <span key={t.label} data-mw="tab">
            {t.label}
          </span>
        ))}
        <span data-mw="more">
          More <span aria-hidden="true">▾</span>
        </span>
      </div>
    </nav>
  )
}
