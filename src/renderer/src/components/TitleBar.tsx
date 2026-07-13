import './titlebar-redesign.css'
import { useStore } from '../store'
import type { Tab } from '../store'
import { DevStatusPanel } from './DevStatusPanel'
import { DemoMenu } from './DemoMenu'
import { Tabs, TabList, Tab as TabBtn } from '../a11y/Tabs'

/**
 * id kept only so App.tsx keeps compiling; the header search input was removed
 * (search now lives exclusively in the Cmd+K command palette).
 */
export const SEARCH_INPUT_ID = 'header-search-input'

/** id on the notification bell so the Nudges popover (anchored in App.tsx) can position to it. */
export const NUDGE_BELL_ID = 'tb-notification-bell'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'focus', label: 'Brief' },
  { id: 'list', label: 'List' },
  { id: 'companion', label: 'Companion' }
]

export function TitleBar(): JSX.Element {
  const tab = useStore((s) => s.tab)
  const setTab = useStore((s) => s.setTab)
  const nudges = useStore((s) => s.nudges)
  const nudgesOpen = useStore((s) => s.nudgesOpen)
  const setNudges = useStore((s) => s.setNudges)
  const setSidebar = useStore((s) => s.setSidebar)
  // DEV-ONLY background-process status menu.
  const devStatus = useStore((s) => s.devStatus)
  const devPanelOpen = useStore((s) => s.devPanelOpen)
  const setDevPanel = useStore((s) => s.setDevPanel)

  const weekday = new Date().toLocaleDateString(undefined, { weekday: 'short' })

  return (
    <div className="titlebar">
      <div className="tb-spacer">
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
      </div>

      <Tabs value={tab} onChange={(v) => setTab(v as Tab)}>
        <TabList aria-label="Main view" className="tb-switcher">
          {TABS.map((t) => (
            <TabBtn
              key={t.id}
              value={t.id}
              className={'btn-reset' + (tab === t.id ? ' active' : '')}
            >
              {t.label}
            </TabBtn>
          ))}
        </TabList>
      </Tabs>

      <div className="tb-spacer tb-spacer-right">
        <DemoMenu />
        <button
          type="button"
          id={NUDGE_BELL_ID}
          className="btn-reset tb-bell"
          aria-label="Notifications"
          aria-expanded={nudgesOpen}
          onClick={() => setNudges(!nudgesOpen)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M8 1.75a3.5 3.5 0 0 0-3.5 3.5c0 2.7-.7 4.1-1.4 4.9-.3.35-.05.85.4.85h9c.45 0 .7-.5.4-.85-.7-.8-1.4-2.2-1.4-4.9A3.5 3.5 0 0 0 8 1.75Z"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path
              d="M6.5 13a1.5 1.5 0 0 0 3 0"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </svg>
          {nudges.length > 0 ? <span className="tb-bell-dot" aria-hidden="true" /> : null}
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
