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

/** Provider folder names that merely alias a well-known mailbox — hidden from the Folders list. */
const WELL_KNOWN_ALIASES = new Set([
  'inbox',
  'sent',
  'sent items',
  'sent mail',
  'drafts',
  'draft',
  'archive',
  'all mail',
  'trash',
  'deleted',
  'deleted items',
  'bin',
  'spam',
  'junk',
  'junk email',
  'junk e-mail',
  'outbox'
])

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

  const account = accounts[0]
  // Strip provider/mock suffix like "Ahmed (Gmail · mock)" → "Ahmed" for a clean header.
  const accountName = (account?.displayName ?? 'Account').replace(/\s*\([^)]*\)\s*$/, '')

  // Custom provider folders that don't map to a well-known scope (wellKnown === null) stay as
  // display-name label filters; well-known folders are driven by the explicit nav below. Provider
  // folder names that are really aliases of a well-known mailbox (e.g. Graph "Sent Items" / "Junk
  // Email" / "Deleted Items") are dropped here so they don't duplicate the Mailboxes section.
  const customFolders = dedupeByName(
    labels.filter(
      (l) =>
        l.kind === 'folder' &&
        l.wellKnown === null &&
        !WELL_KNOWN_ALIASES.has(l.name.trim().toLowerCase())
    )
  )
  // AI Labels group reflects the dynamic AI taxonomy (kind='category') ordered by sortOrder, plus any
  // user-defined filter labels. Category labels carry their own color (rendered as the row dot).
  const aiLabels = dedupeByName(
    labels
      .filter((l) => l.kind === 'category' || l.kind === 'user')
      .sort((a, b) => a.sortOrder - b.sortOrder)
  )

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
            <div className="nm">{accountName}</div>
            <div className="em">{account?.email ?? ''}</div>
          </div>
        </div>

        <nav className="sb-nav">
          <div className="sb-group">
            <div className="gh">Mailboxes</div>
            {WELL_KNOWN_FOLDERS.map((f) => (
              <button
                type="button"
                className={'btn-reset sb-item' + (!snoozedView && activeFolder === f ? ' active' : '')}
                aria-pressed={!snoozedView && activeFolder === f}
                key={f}
                onClick={() => pickFolder(f)}
              >
                <span>{FOLDER_LABELS[f]}</span>
              </button>
            ))}
            <button
              type="button"
              className={'btn-reset sb-item' + (snoozedView ? ' active' : '')}
              aria-pressed={snoozedView}
              onClick={() => {
                void showSnoozed()
                setSidebar(false)
              }}
            >
              <span>Snoozed</span>
            </button>
          </div>

          {customFolders.length > 0 ? (
            <div className="sb-group">
              <div className="gh">Folders</div>
              {customFolders.map((l) => {
                const ct = countFor(l.name)
                return (
                  <button
                    type="button"
                    className={'btn-reset sb-item' + (activeLabel === l.name ? ' active' : '')}
                    aria-pressed={activeLabel === l.name}
                    key={l.id}
                    onClick={() => pickLabel(l.name)}
                  >
                    <span>{l.name}</span>
                    {ct > 0 ? <span className="ct">{ct}</span> : null}
                  </button>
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
                  <button
                    type="button"
                    className={'btn-reset sb-item' + (activeLabel === l.name ? ' active' : '')}
                    aria-pressed={activeLabel === l.name}
                    key={l.id}
                    onClick={() => pickLabel(l.name)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      {l.color ? (
                        <span
                          aria-hidden="true"
                          className="sb-dot"
                          style={{ background: l.color }}
                        />
                      ) : null}
                      {l.name}
                    </span>
                    {ct > 0 ? <span className="ct">{ct}</span> : null}
                  </button>
                )
              })}
              <button
                type="button"
                className="btn-reset sb-item"
                onClick={() => {
                  const n = window.prompt('New filter name')
                  if (n) void createFilter(n)
                }}
              >
                <span>+ New filter</span>
              </button>
            </div>
          ) : null}
        </nav>

        <div className="sb-foot">
          <button type="button" className="btn-reset sb-item" onClick={() => setNudges(true)}>
            <span>Nudges</span>
            {nudges.length > 0 ? <span className="ct">{nudges.length}</span> : null}
          </button>
          <button type="button" className="btn-reset sb-item" onClick={() => setSettings(true)}>
            <span>Add account</span>
          </button>
          <button type="button" className="btn-reset sb-item" onClick={() => setSettings(true)}>
            <span>Settings</span>
          </button>
        </div>
      </aside>
    </>
  )
}
