import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ReactNode
} from 'react'

/**
 * Minimal WAI-ARIA Authoring Practices tab pattern with roving tabindex + manual activation.
 *
 * Why manual activation: this app's tabs (Brief / List / Companion) trigger non-trivial pane swaps
 * (route changes, fetching). Auto-activating on arrow-key focus would thrash; users arrow to a tab
 * then press Enter/Space to commit.
 */

interface TabsContext {
  value: string
  onChange: (value: string) => void
  baseId: string
  registerTab: (value: string, el: HTMLButtonElement | null) => void
  orientation: 'horizontal' | 'vertical'
}

const Ctx = createContext<TabsContext | null>(null)

function useTabs(): TabsContext {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('Tab components must be inside <Tabs>')
  return ctx
}

interface TabsProps {
  value: string
  onChange: (value: string) => void
  /** Defaults to 'horizontal'. Affects which arrow keys move focus. */
  orientation?: 'horizontal' | 'vertical'
  children: ReactNode
}

export function Tabs({ value, onChange, orientation = 'horizontal', children }: TabsProps): JSX.Element {
  const baseId = useId()
  const tabsRef = useRef<Map<string, HTMLButtonElement>>(new Map())

  const registerTab = useCallback((v: string, el: HTMLButtonElement | null) => {
    if (el) tabsRef.current.set(v, el)
    else tabsRef.current.delete(v)
  }, [])

  const ctx = useMemo<TabsContext>(
    () => ({ value, onChange, baseId, registerTab, orientation }),
    [value, onChange, baseId, registerTab, orientation]
  )

  // Expose the map via the context so TabList can read it during keydown without re-renders.
  ;(ctx as TabsContext & { _tabs: Map<string, HTMLButtonElement> })._tabs = tabsRef.current

  return <Ctx.Provider value={ctx}>{children}</Ctx.Provider>
}

interface TabListProps {
  'aria-label': string
  className?: string
  children: ReactNode
}

export function TabList({ 'aria-label': label, className, children }: TabListProps): JSX.Element {
  const ctx = useTabs()
  const ref = useRef<HTMLDivElement | null>(null)

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const horizontal = ctx.orientation === 'horizontal'
    const next = horizontal ? 'ArrowRight' : 'ArrowDown'
    const prev = horizontal ? 'ArrowLeft' : 'ArrowUp'
    if (!['Home', 'End', next, prev].includes(e.key)) return
    const tabs = ref.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    if (!tabs || tabs.length === 0) return
    const list = Array.from(tabs)
    const active = document.activeElement as HTMLElement | null
    const idx = list.findIndex((t) => t === active)
    let target = idx
    if (e.key === next) target = idx < 0 ? 0 : (idx + 1) % list.length
    else if (e.key === prev) target = idx <= 0 ? list.length - 1 : idx - 1
    else if (e.key === 'Home') target = 0
    else if (e.key === 'End') target = list.length - 1
    e.preventDefault()
    list[target]?.focus()
  }

  return (
    <div
      ref={ref}
      role="tablist"
      aria-label={label}
      aria-orientation={ctx.orientation}
      className={className}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  )
}

interface TabProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value'> {
  value: string
  children: ReactNode
}

export function Tab({ value, children, onClick, onKeyDown, className, ...rest }: TabProps): JSX.Element {
  const ctx = useTabs()
  const selected = ctx.value === value
  const tabId = `${ctx.baseId}-tab-${value}`
  const panelId = `${ctx.baseId}-panel-${value}`
  const ref = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    ctx.registerTab(value, ref.current)
    return () => ctx.registerTab(value, null)
  }, [ctx, value])

  const handleKey = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    onKeyDown?.(e)
    if (e.defaultPrevented) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      ctx.onChange(value)
    }
  }

  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      id={tabId}
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      className={className}
      onClick={(e) => {
        onClick?.(e)
        ctx.onChange(value)
      }}
      onKeyDown={handleKey}
      {...rest}
    >
      {children}
    </button>
  )
}

interface TabPanelProps {
  value: string
  className?: string
  children: ReactNode
}

export function TabPanel({ value, className, children }: TabPanelProps): JSX.Element | null {
  const ctx = useTabs()
  if (ctx.value !== value) return null
  const tabId = `${ctx.baseId}-tab-${value}`
  const panelId = `${ctx.baseId}-panel-${value}`
  return (
    <div
      role="tabpanel"
      id={panelId}
      aria-labelledby={tabId}
      tabIndex={0}
      className={className}
    >
      {children}
    </div>
  )
}
