import { useStore } from '../store'
import { WELL_KNOWN_FOLDERS } from '@shared/domain/model'
import type { Label, WellKnownFolder } from '@shared/domain/model'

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

/** Display names for the six well-known folder scopes. */
const FOLDER_LABELS: Record<WellKnownFolder, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  archive: 'Archive',
  trash: 'Trash',
  spam: 'Spam'
}

export function SidebarDrawer(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const labels = useStore((s) => s.labels)
  const threads = useStore((s) => s.threads)
  const activeFolder = useStore((s) => s.activeFolder)
  const snoozedView = useStore((s) => s.snoozedView)
  const activeLabel = useStore((s) => s.activeLabel)
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const nudges = useStore((s) => s.nudges)
  const setSidebar = useStore((s) => s.setSidebar)
  const setFolder = useStore((s) => s.setFolder)
  const showSnoozed = useStore((s) => s.showSnoozed)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const createFilter = useStore((s) => s.createFilter)
  const setNudges = useStore((s) => s.setNudges)
  const setSettings = useStore((s) => s.setSettings)
  const openCompose = useStore((s) => s.openCompose)

  const account = accounts[0]

  // Custom provider folders that don't map to a well-known scope (wellKnown === null) stay as
  // display-name label filters; well-known folders are driven by the explicit nav below.
  const customFolders = dedupeByName(
    labels.filter((l) => l.kind === 'folder' && l.wellKnown === null)
  )
  const aiLabels = dedupeByName(labels.filter((l) => l.kind === 'system' || l.kind === 'user'))

  const countFor = (name: string): number =>
    threads.filter((t) => t.labels.some((l) => l.name === name)).length

  const pickFolder = (f: WellKnownFolder): void => {
    void setFolder(f)
    setSidebar(false)
  }

  const pickLabel = (name: string): void => {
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
          <div className="sb-group">
            <div className="gh">Mailboxes</div>
            {WELL_KNOWN_FOLDERS.map((f) => (
              <div
                className={'sb-item' + (!snoozedView && activeFolder === f ? ' active' : '')}
                key={f}
                onClick={() => pickFolder(f)}
              >
                <span>{FOLDER_LABELS[f]}</span>
              </div>
            ))}
            <div
              className={'sb-item' + (snoozedView ? ' active' : '')}
              onClick={() => {
                void showSnoozed()
                setSidebar(false)
              }}
            >
              <span>Snoozed</span>
            </div>
          </div>

          {customFolders.length > 0 ? (
            <div className="sb-group">
              <div className="gh">Folders</div>
              {customFolders.map((l) => {
                const ct = countFor(l.name)
                return (
                  <div
                    className={'sb-item' + (activeLabel === l.name ? ' active' : '')}
                    key={l.id}
                    onClick={() => pickLabel(l.name)}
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
                    onClick={() => pickLabel(l.name)}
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
          <div
            className="sb-item"
            onClick={() => {
              openCompose('new')
              setSidebar(false)
            }}
          >
            <span>Compose</span>
          </div>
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
