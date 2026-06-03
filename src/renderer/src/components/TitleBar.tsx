import { useStore } from '../store'

export function TitleBar(): JSX.Element {
  const companionOpen = useStore((s) => s.companionOpen)
  const setCompanion = useStore((s) => s.setCompanion)
  const setSidebar = useStore((s) => s.setSidebar)
  const setCmdk = useStore((s) => s.setCmdk)

  const weekday = new Date().toLocaleDateString(undefined, { weekday: 'short' })

  return (
    <div className="titlebar">
      <div className="tb-left">
        <div className="menu-btn" title="Menu" onClick={() => setSidebar(true)}>
          <span></span>
          <span></span>
          <span></span>
        </div>
      </div>
      <div className="tb-search" onClick={() => setCmdk(true)}>
        <span className="ph">Search your mail, or ask anything…</span>
        <kbd>⌘K</kbd>
      </div>
      <div className="tb-right">
        <div
          className={'comp-toggle' + (companionOpen ? '' : ' off')}
          onClick={() => setCompanion(!companionOpen)}
        >
          <span className="dot"></span>Companion
        </div>
        <span className="tb-day">{weekday}</span>
      </div>
    </div>
  )
}
