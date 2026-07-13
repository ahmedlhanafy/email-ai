import { useEffect } from 'react'
import { useStore } from './store'
import { useIpcEvent } from './ipc/client'
import { TitleBar } from './components/TitleBar'
import { InboxPane } from './components/InboxPane'
import { SearchResultsPane } from './components/SearchResultsPane'
import { ResizeHandle } from './components/ResizeHandle'
import { DetailPane } from './components/DetailPane'
import { BriefPane } from './components/BriefPane'
import { CompanionTab } from './components/CompanionTab'
import { Sidebar } from './components/Sidebar'
import { CommandPalette } from './components/CommandPalette'
import { ShortcutsOverlay } from './components/Overlays'
import { SettingsDialog } from './components/SettingsDialog'
import { NudgesPopover } from './components/NudgesPopover'
import { ComposeOverlay } from './components/ComposeOverlay'
import { ToastStack } from './components/ToastStack'
import { ModelDownloadBanner } from './components/ModelDownloadBanner'
import { ReauthBanner } from './components/ReauthBanner'
import { Onboarding } from './components/Onboarding'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'

export function App(): JSX.Element {
  const ready = useStore((s) => s.ready)
  const accounts = useStore((s) => s.accounts)
  const tab = useStore((s) => s.tab)
  const searchActive = useStore((s) => s.search.active)
  // Read up top so it's called unconditionally — early returns below otherwise skip this useStore and
  // break the rules of hooks ("Rendered more hooks than during the previous render").
  const sidebarWidth = useStore((s) => s.sidebarWidth)

  const init = useStore((s) => s.init)
  const onChangeset = useStore((s) => s.onChangeset)
  const onNudge = useStore((s) => s.onNudge)
  const onSyncStatus = useStore((s) => s.onSyncStatus)
  const loadDrafts = useStore((s) => s.loadDrafts)
  const pushToast = useStore((s) => s.pushToast)
  const onAskChunk = useStore((s) => s.onAskChunk)
  const onAskDone = useStore((s) => s.onAskDone)
  const onAgentEvent = useStore((s) => s.onAgentEvent)
  const onAiChunk = useStore((s) => s.onAiChunk)
  const onAiDone = useStore((s) => s.onAiDone)
  const onAutoReplyChunk = useStore((s) => s.onAutoReplyChunk)
  const onAutoReplyDone = useStore((s) => s.onAutoReplyDone)
  const onModelProgress = useStore((s) => s.onModelProgress)
  const onDevStatus = useStore((s) => s.onDevStatus)
  const onLlmCalls = useStore((s) => s.onLlmCalls)
  const hydrateCompose = useStore((s) => s.hydrateCompose)

  useEffect(() => {
    void init()
  }, [init])

  useIpcEvent('sync:changeset', (cs) => onChangeset(cs))
  useIpcEvent('labels:assigned', () => onChangeset())
  useIpcEvent('nudge:new', (n) => onNudge(n))
  useIpcEvent('sync:status', (s) => onSyncStatus(s))
  useIpcEvent('ui:toast', (t) => pushToast(t))
  // Streaming AI surfaces (runId-keyed; the store applies the stale-run guard).
  useIpcEvent('ask:chunk', (p) => onAskChunk(p))
  useIpcEvent('ask:done', (p) => onAskDone(p))
  useIpcEvent('agent:event', (p) => onAgentEvent(p))
  useIpcEvent('ai:chunk', (p) => onAiChunk(p))
  useIpcEvent('ai:done', (p) => onAiDone(p))
  // Inline auto-draft reply stream (separate runId space from the composer's ai:chunk/ai:done).
  useIpcEvent('autoreply:chunk', (p) => onAutoReplyChunk(p))
  useIpcEvent('autoreply:done', (p) => onAutoReplyDone(p))
  // First-run on-device model download progress → non-blocking banner.
  useIpcEvent('ai:modelProgress', (p) => onModelProgress(p))
  // DEV-ONLY background-process status → title-bar dev menu. The event never fires in a packaged
  // build, but the handler is dev-gated too for cleanliness.
  useIpcEvent('dev:status', (p) => {
    if (import.meta.env.DEV) onDevStatus(p)
  })
  // DEV-ONLY LLM inspector snapshot → Companion/Brief dev menu. Never fires in a packaged build.
  useIpcEvent('dev:llmCall', (p) => {
    if (import.meta.env.DEV) onLlmCalls(p)
  })
  // Always refresh drafts (not only in the Drafts folder): the reading pane surfaces a thread's
  // pending reply draft, so the global list must stay current everywhere.
  useIpcEvent('mail:sent', () => void loadDrafts())
  useIpcEvent('mail:draftsChanged', () => void loadDrafts())
  // Persisted agent sessions changed in main (rename/delete/new transcript) — re-read the list.
  useIpcEvent('sessions:updated', (p) => useStore.getState().onSessionsUpdated(p))
  // OS-notification click-through: land on the list view and open the referenced thread (if any).
  useIpcEvent('app:openThread', ({ threadId }) => {
    const s = useStore.getState()
    s.setTab('list')
    s.setNudges(false)
    s.setSettings(false)
    if (threadId) void s.openThreadAndSurface(threadId)
  })
  // App-menu "New Message" / tray Compose / clicked mailto: link — open a fresh compose pre-filled
  // with any parsed fields (all optional; a bare trigger sends {}). openCompose seeds the signature.
  useIpcEvent('compose:new', (p) => {
    const s = useStore.getState()
    s.setSettings(false)
    s.setNudges(false)
    s.openCompose('new', {
      ...(p.to ? { to: p.to } : {}),
      ...(p.cc ? { cc: p.cc } : {}),
      ...(p.bcc ? { bcc: p.bcc } : {}),
      ...(p.subject !== undefined ? { subject: p.subject } : {}),
      ...(p.bodyText !== undefined ? { bodyText: p.bodyText } : {})
    })
  })
  // A composer popped back in from a detached window — restore its full in-progress state inline.
  useIpcEvent('compose:hydrate', (p) => hydrateCompose(p.state))
  // App-menu "Settings…" (Cmd+,) — open the settings panel.
  useIpcEvent('app:openSettings', () => {
    useStore.getState().setSettings(true)
  })
  // App-menu "Search" (Cmd+F) — search now lives in the command palette (Cmd+K), so open that.
  useIpcEvent('app:focusSearch', () => {
    useStore.getState().setCmdk(true)
  })

  // App-wide triage/navigation keyboard layer (no-ops while typing or in an overlay).
  useKeyboardShortcuts()

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const s = useStore.getState()
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        s.setCmdk(!s.cmdkOpen)
      } else if (e.key === 'Escape') {
        if (s.compose) s.closeCompose()
        else if (s.shortcutsOpen) s.setShortcuts(false)
        else if (s.cmdkOpen) s.setCmdk(false)
        else if (s.settingsOpen) s.setSettings(false)
        else if (s.nudgesOpen) s.setNudges(false)
        else if (s.search.active) s.clearSearch()
        else if (s.sidebarOpen) s.setSidebar(false)
        else if (s.selected.size > 0) s.clearSelection()
        else if (s.detail) s.closeDetail()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  if (!ready) {
    return (
      <div className="window">
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'var(--serif)',
            color: 'var(--gray-2)',
            fontSize: 16
          }}
        >
          Starting…
        </div>
      </div>
    )
  }

  if (accounts.length === 0) {
    return (
      <>
        <Onboarding />
        <ModelDownloadBanner />
      </>
    )
  }

  // The unified sidebar is docked (part of the layout, content shifts right) in List & Companion, and
  // hidden by default in Focus — where the title-bar hamburger reveals it as an overlay drawer.
  const windowClass = 'window' + (tab !== 'focus' ? ' sidebar-pinned' : '')
  // `--sidebar-w` drives both the sidebar's width and the docked panes' left margin in CSS, so the
  // rail and the content shift together as the user drags. (sidebarWidth is read above the early
  // returns so the rules of hooks aren't violated.)
  const windowStyle = { ['--sidebar-w' as string]: `${sidebarWidth}px` } as React.CSSProperties

  const mainLabel =
    tab === 'companion' ? 'Companion' : tab === 'focus' && !searchActive ? 'Brief' : 'Inbox'

  return (
    <div className={windowClass} style={windowStyle}>
      <a href="#app-main" className="skip-link">
        Skip to main content
      </a>
      <TitleBar />
      <main id="app-main" className="app-main" aria-label={mainLabel}>
        {tab === 'companion' ? (
          <CompanionTab />
        ) : tab === 'focus' && !searchActive ? (
          <div className="panes brief-stage">
            <BriefPane />
          </div>
        ) : (
          <div className="panes">
            {searchActive ? <SearchResultsPane /> : <InboxPane />}
            <ResizeHandle />
            <DetailPane />
          </div>
        )}
      </main>
      <Sidebar />
      <CommandPalette />
      <SettingsDialog />
      <NudgesPopover />
      <ShortcutsOverlay />
      <ComposeOverlay />
      <ToastStack />
      <ModelDownloadBanner />
      <ReauthBanner />
    </div>
  )
}
