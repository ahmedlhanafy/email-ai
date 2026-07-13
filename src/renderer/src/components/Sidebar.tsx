import { useEffect, useRef, useState } from 'react'
import './sidebar.css'
import { useStore } from '../store'
import { SidebarResizeHandle } from './SidebarResizeHandle'
import { WELL_KNOWN_FOLDERS } from '@shared/domain/model'
import type { Label, WellKnownFolder } from '@shared/domain/model'
import type { SessionSummary, SessionGroup } from '@shared/domain/sessions'
import type { AccountId } from '@shared/domain/ids'

/**
 * The single, adaptive left rail. ONE component for the whole app: a shared account header at the top,
 * a Settings entry at the foot, and a NAV BODY that swaps by the active tab — mailboxes/folders/labels
 * in List & Focus, the persisted agent-session list in Companion.
 *
 * Visibility is driven by the tab, not a manual pin: it's DOCKED (part of the layout) in List & Companion
 * and HIDDEN BY DEFAULT in Focus, where the title-bar hamburger reveals it as an overlay drawer. The
 * docking/shift is handled in CSS via `.window.sidebar-pinned` (App.tsx applies that class when
 * tab !== 'focus'); here we mirror it onto `.sidebar` as `.open.pinned`.
 */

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

/** Mailbox / folder / AI-label nav — shown in List & Focus. Mirrors the old SidebarDrawer body. */
function MailboxNav({ closeAfterNav }: { closeAfterNav: () => void }): JSX.Element {
  const labels = useStore((s) => s.labels)
  const threads = useStore((s) => s.threads)
  const tab = useStore((s) => s.tab)
  const activeFolder = useStore((s) => s.activeFolder)
  const snoozedView = useStore((s) => s.snoozedView)
  const activeLabel = useStore((s) => s.activeLabel)
  const setFolder = useStore((s) => s.setFolder)
  const showSnoozed = useStore((s) => s.showSnoozed)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const setTab = useStore((s) => s.setTab)
  const createFilter = useStore((s) => s.createFilter)

  // Custom provider folders that don't map to a well-known scope stay as display-name label filters;
  // well-known folders are driven by the explicit nav below. Alias names are dropped to avoid dupes.
  const customFolders = dedupeByName(
    labels.filter(
      (l) =>
        l.kind === 'folder' &&
        l.wellKnown === null &&
        !WELL_KNOWN_ALIASES.has(l.name.trim().toLowerCase())
    )
  )
  const aiLabels = dedupeByName(
    labels
      .filter((l) => l.kind === 'category' || l.kind === 'user')
      .sort((a, b) => a.sortOrder - b.sortOrder)
  )

  const countFor = (name: string): number =>
    threads.filter((t) => t.labels.some((l) => l.name === name)).length

  // Picking a mailbox/label from the Focus drawer should land you on the List so the result is visible.
  const toList = (): void => {
    if (tab !== 'list') setTab('list')
  }
  const pickFolder = (f: WellKnownFolder): void => {
    void setFolder(f)
    toList()
    closeAfterNav()
  }
  const pickLabel = (name: string): void => {
    setActiveLabel(name)
    toList()
    closeAfterNav()
  }

  return (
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
            toList()
            closeAfterNav()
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
                    <span aria-hidden="true" className="sb-dot" style={{ background: l.color }} />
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
  )
}

/**
 * One session row. Mirrors the .sb-item look; rename / move / delete live in a hover-revealed "⋯"
 * cluster on the right. Deliberately simple (window.prompt/confirm) for v1, like the rest of the app.
 */
function SessionRow({
  session,
  groups
}: {
  session: SessionSummary
  groups: SessionGroup[]
}): JSX.Element {
  const activeSessionId = useStore((s) => s.activeSessionId)
  const selectSession = useStore((s) => s.selectSession)
  const renameSession = useStore((s) => s.renameSession)
  const deleteSession = useStore((s) => s.deleteSession)
  const moveSession = useStore((s) => s.moveSession)

  const active = activeSessionId === session.id

  const rename = (e: React.MouseEvent): void => {
    e.stopPropagation()
    const n = window.prompt('Rename session', session.title)
    if (n && n.trim()) void renameSession(session.id, n.trim())
  }
  const remove = (e: React.MouseEvent): void => {
    e.stopPropagation()
    if (window.confirm(`Delete “${session.title}”?`)) void deleteSession(session.id)
  }
  const move = (e: React.MouseEvent): void => {
    e.stopPropagation()
    const lines = groups.map((g, i) => `${i + 1}. ${g.name}`).join('\n')
    const raw = window.prompt(
      `Move to which group? (0 = Ungrouped)\n${lines}`,
      session.groupId ? String(groups.findIndex((g) => g.id === session.groupId) + 1) : '0'
    )
    if (raw == null) return
    const idx = parseInt(raw.trim(), 10)
    if (Number.isNaN(idx)) return
    const target = idx <= 0 ? null : (groups[idx - 1]?.id ?? null)
    void moveSession(session.id, target)
  }

  const sessionLabel = session.title || 'Untitled'

  return (
    <div className={'sb-item sb-session' + (active ? ' active' : '')}>
      <button
        type="button"
        className="btn-reset sb-session-main"
        aria-pressed={active}
        onClick={() => void selectSession(session.id)}
      >
        <span className="sb-session-title">{sessionLabel}</span>
      </button>
      <span className="sb-session-actions" role="group" aria-label={`Actions for ${sessionLabel}`}>
        <button
          type="button"
          className="btn-reset sb-act"
          aria-label={`Rename ${sessionLabel}`}
          onClick={rename}
        >
          ✎
        </button>
        <button
          type="button"
          className="btn-reset sb-act"
          aria-label={`Move ${sessionLabel} to group`}
          onClick={move}
        >
          ⇄
        </button>
        <button
          type="button"
          className="btn-reset sb-act"
          aria-label={`Delete ${sessionLabel}`}
          onClick={remove}
        >
          ✕
        </button>
      </span>
    </div>
  )
}

/** A group header (.gh look) with inline rename/delete affordances, followed by its session rows. */
function GroupBlock({
  group,
  sessions,
  groups
}: {
  group: SessionGroup
  sessions: SessionSummary[]
  groups: SessionGroup[]
}): JSX.Element {
  const renameGroup = useStore((s) => s.renameGroup)
  const deleteGroup = useStore((s) => s.deleteGroup)

  const rename = (): void => {
    const n = window.prompt('Rename group', group.name)
    if (n && n.trim()) void renameGroup(group.id, n.trim())
  }
  const remove = (): void => {
    if (window.confirm(`Delete group “${group.name}”? Its sessions become ungrouped.`)) {
      void deleteGroup(group.id)
    }
  }

  return (
    <div className="sb-group">
      <div className="gh sb-gh">
        <span className="sb-gh-name">{group.name}</span>
        <span className="sb-gh-actions" role="group" aria-label={`Actions for ${group.name}`}>
          <button
            type="button"
            className="btn-reset sb-act"
            aria-label={`Rename group ${group.name}`}
            onClick={rename}
          >
            ✎
          </button>
          <button
            type="button"
            className="btn-reset sb-act"
            aria-label={`Delete group ${group.name}`}
            onClick={remove}
          >
            ✕
          </button>
        </span>
      </div>
      {sessions.map((s) => (
        <SessionRow key={s.id} session={s} groups={groups} />
      ))}
    </div>
  )
}

/** Persisted agent-session list — shown in the Companion tab. Mirrors the old SessionSidebar body. */
function SessionsNav(): JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const sessionGroups = useStore((s) => s.sessionGroups)
  const newSession = useStore((s) => s.newSession)

  const ungrouped = sessions.filter((s) => s.groupId == null)
  const sessionsFor = (groupId: string): SessionSummary[] =>
    sessions.filter((s) => s.groupId === groupId)

  return (
    <>
      <div className="sb-newbar">
        <button type="button" className="btn-reset sb-new" onClick={() => newSession()}>
          + New session
        </button>
      </div>

      <nav className="sb-nav">
        {sessionGroups.map((g) => (
          <GroupBlock key={g.id} group={g} sessions={sessionsFor(g.id)} groups={sessionGroups} />
        ))}

        <div className="sb-group">
          {sessionGroups.length > 0 ? <div className="gh">Ungrouped</div> : null}
          {ungrouped.map((s) => (
            <SessionRow key={s.id} session={s} groups={sessionGroups} />
          ))}
          {sessions.length === 0 ? (
            <div className="sb-empty">No sessions yet. Start a new task to begin.</div>
          ) : null}
        </div>
      </nav>
    </>
  )
}

/** Strip provider/mock suffix like "Ahmed (Gmail · mock)" → "Ahmed" for a clean header. */
function cleanName(name: string | undefined): string {
  return (name ?? 'Account').replace(/\s*\([^)]*\)\s*$/, '')
}

/**
 * Account scope selector. Replaces the static account header with a dropdown: "All accounts" plus
 * one row per connected account. Picking a row sets the store's `selectedAccountId` (null = All),
 * which scopes the relevant IPC calls. Popover closes on outside click / Escape, mirroring SnoozeMenu.
 */
function AccountSelector(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const selectedAccountId = useStore((s) => s.selectedAccountId)
  const setSelectedAccount = useStore((s) => s.setSelectedAccount)

  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        btnRef.current?.focus()
      }
    }
    // Defer the doc listener so the opening click doesn't immediately close it.
    const id = window.setTimeout(() => document.addEventListener('mousedown', onDoc), 0)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const selected = accounts.find((a) => a.id === selectedAccountId) ?? null
  const headName = selected ? cleanName(selected.displayName) : 'All accounts'
  const headEmail = selected
    ? selected.email
    : `${accounts.length} ${accounts.length === 1 ? 'inbox' : 'inboxes'}`

  const pick = (id: AccountId | null): void => {
    void setSelectedAccount(id)
    setOpen(false)
    btnRef.current?.focus()
  }

  return (
    <div className="sb-acct-wrap" ref={wrapRef}>
      <button
        ref={btnRef}
        type="button"
        className="btn-reset sb-acct-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sb-acct-now">
          <span className="nm">{headName}</span>
          <span className="em">{headEmail}</span>
        </span>
        <span aria-hidden="true" className="sb-acct-chev">
          ⌄
        </span>
      </button>

      {open ? (
        <div role="menu" aria-label="Switch account scope" className="sb-acct-menu">
          <button
            type="button"
            role="menuitemradio"
            aria-checked={selectedAccountId == null}
            className={'btn-reset sb-acct-opt' + (selectedAccountId == null ? ' active' : '')}
            onClick={() => pick(null)}
          >
            <span className="sb-acct-opt-text">
              <span className="nm">All accounts</span>
              <span className="em">
                {accounts.length} {accounts.length === 1 ? 'inbox' : 'inboxes'}
              </span>
            </span>
            <span aria-hidden="true" className="sb-acct-check">
              {selectedAccountId == null ? '✓' : ''}
            </span>
          </button>
          {accounts.map((a) => {
            const active = a.id === selectedAccountId
            return (
              <button
                key={a.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={'btn-reset sb-acct-opt' + (active ? ' active' : '')}
                onClick={() => pick(a.id)}
              >
                <span className="sb-acct-opt-text">
                  <span className="nm">{cleanName(a.displayName)}</span>
                  <span className="em">{a.email}</span>
                </span>
                <span aria-hidden="true" className="sb-acct-check">
                  {active ? '✓' : ''}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

export function Sidebar(): JSX.Element {
  const tab = useStore((s) => s.tab)
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const setSidebar = useStore((s) => s.setSidebar)
  const setSettings = useStore((s) => s.setSettings)
  const loadSessions = useStore((s) => s.loadSessions)

  // Docked (in the layout) in List & Companion; an overlay drawer (hidden by default) in Focus.
  const docked = tab !== 'focus'

  // Safety refresh so the session list is current whenever the Companion tab is shown.
  useEffect(() => {
    if (tab === 'companion') void loadSessions()
  }, [tab, loadSessions])

  // In the Focus overlay drawer, navigating closes it; when docked it stays put.
  const closeAfterNav = (): void => {
    if (!docked) setSidebar(false)
  }

  return (
    <>
      <div
        className={'scrim' + (sidebarOpen && !docked ? ' show' : '')}
        onClick={() => setSidebar(false)}
      ></div>
      <aside
        className={'sidebar' + (sidebarOpen || docked ? ' open' : '') + (docked ? ' pinned' : '')}
        aria-label="Sidebar"
      >
        <div className="sb-acct">
          <AccountSelector />
        </div>

        {tab === 'companion' ? <SessionsNav /> : <MailboxNav closeAfterNav={closeAfterNav} />}

        <div className="sb-foot">
          <button type="button" className="btn-reset sb-item" onClick={() => setSettings(true)}>
            <span>Settings</span>
          </button>
        </div>
        <SidebarResizeHandle />
      </aside>
    </>
  )
}
