import { useStore } from '../store'
import type { Label } from '@shared/domain/model'

function dedupeByName(labels: Label[]): Label[] {
  const seen = new Set<string>()
  const out: Label[] = []
  for (const l of labels) {
    if (seen.has(l.name)) continue
    seen.add(l.name)
    out.push(l)
  }
  return out
}

export function SidebarDrawer(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const labels = useStore((s) => s.labels)
  const threads = useStore((s) => s.threads)
  const activeLabel = useStore((s) => s.activeLabel)
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const nudges = useStore((s) => s.nudges)
  const setSidebar = useStore((s) => s.setSidebar)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const createFilter = useStore((s) => s.createFilter)
  const setNudges = useStore((s) => s.setNudges)
  const setSettings = useStore((s) => s.setSettings)

  const account = accounts[0]
  const mailboxes = dedupeByName(labels.filter((l) => l.kind === 'folder'))
  const aiLabels = dedupeByName(labels.filter((l) => l.kind === 'system' || l.kind === 'user'))

  const countFor = (name: string): number =>
    threads.filter((t) => t.labels.some((l) => l.name === name)).length

  const pick = (name: string): void => {
    setActiveLabel(name)
    setSidebar(false)
  }

  return (
    <>
      <div className={'scrim' + (sidebarOpen ? ' show' : '')} onClick={() => setSidebar(false)}></div>
      <aside className={'sidebar' + (sidebarOpen ? ' open' : '')}>
        <div className="sb-acct">
          <div className="now">
            <div>
              <div className="nm">{account?.displayName ?? 'Account'}</div>
              <div className="em">{account?.email ?? ''}</div>
            </div>
            <div className="chev">▾</div>
          </div>
        </div>

        <nav className="sb-nav">
          {mailboxes.length > 0 ? (
            <div className="sb-group">
              <div className="gh">Mailboxes</div>
              {mailboxes.map((l) => {
                const ct = countFor(l.name)
                return (
                  <div
                    className={'sb-item' + (activeLabel === l.name ? ' active' : '')}
                    key={l.id}
                    onClick={() => pick(l.name)}
                  >
                    <span>{l.name}</span>
                    {ct > 0 ? <span className="ct">{ct}</span> : null}
                  </div>
                )
              })}
            </div>
          ) : null}

          {aiLabels.length > 0 ? (
            <div className="sb-group">
              <div className="gh">AI Labels</div>
              {aiLabels.map((l) => {
                const ct = countFor(l.name)
                return (
                  <div
                    className={'sb-item' + (activeLabel === l.name ? ' active' : '')}
                    key={l.id}
                    onClick={() => pick(l.name)}
                  >
                    <span>{l.name}</span>
                    {ct > 0 ? <span className="ct">{ct}</span> : null}
                  </div>
                )
              })}
              <div
                className="sb-item"
                onClick={() => {
                  const n = window.prompt('New filter name')
                  if (n) void createFilter(n)
                }}
              >
                <span>+ New filter</span>
              </div>
            </div>
          ) : null}
        </nav>

        <div className="sb-foot">
          <div className="sb-item" onClick={() => setNudges(true)}>
            <span>Nudges</span>
            {nudges.length > 0 ? <span className="ct">{nudges.length}</span> : null}
          </div>
          <div className="sb-item" onClick={() => setSettings(true)}>
            <span>Add account</span>
          </div>
          <div className="sb-item" onClick={() => setSettings(true)}>
            <span>Settings</span>
          </div>
        </div>
      </aside>
    </>
  )
}
