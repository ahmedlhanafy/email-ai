import { useEffect } from 'react'
import { useStore } from './store'
import { useIpcEvent } from './ipc/client'
import { TitleBar } from './components/TitleBar'
import { InboxPane } from './components/InboxPane'
import { SearchResultsPane } from './components/SearchResultsPane'
import { ResizeHandle } from './components/ResizeHandle'
import { DetailPane } from './components/DetailPane'
import { BriefPane } from './components/BriefPane'
import { CompanionPane } from './components/CompanionPane'
import { SidebarDrawer } from './components/SidebarDrawer'
import { CommandPalette } from './components/CommandPalette'
import { SettingsPage, NudgesPage, ShortcutsOverlay } from './components/Overlays'
import { ComposeOverlay } from './components/ComposeOverlay'
import { ToastStack } from './components/ToastStack'
import { ModelDownloadBanner } from './components/ModelDownloadBanner'
import { Onboarding } from './components/Onboarding'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { SEARCH_INPUT_ID } from './components/TitleBar'

export function App(): JSX.Element {
  const ready = useStore((s) => s.ready)
  const accounts = useStore((s) => s.accounts)
  const companionOpen = useStore((s) => s.companionOpen)
  const companionFull = useStore((s) => s.companionFull)
  const settingsOpen = useStore((s) => s.settingsOpen)
  const nudgesOpen = useStore((s) => s.nudgesOpen)
  const briefMode = useStore((s) => s.briefMode)
  const sidebarPinned = useStore((s) => s.sidebarPinned)
  const searchActive = useStore((s) => s.search.active)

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
  const onModelProgress = useStore((s) => s.onModelProgress)
  const onDevStatus = useStore((s) => s.onDevStatus)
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
  // First-run on-device model download progress → non-blocking banner.
  useIpcEvent('ai:modelProgress', (p) => onModelProgress(p))
  // DEV-ONLY background-process status → title-bar dev menu. The event never fires in a packaged
  // build, but the handler is dev-gated too for cleanliness.
  useIpcEvent('dev:status', (p) => {
    if (import.meta.env.DEV) onDevStatus(p)
  })
  useIpcEvent('mail:sent', () => {
    if (useStore.getState().activeFolder === 'drafts') void loadDrafts()
  })
  useIpcEvent('mail:draftsChanged', () => {
    if (useStore.getState().activeFolder === 'drafts') void loadDrafts()
  })
  // OS-notification click-through: focus the mail view and open the referenced thread (if any).
  useIpcEvent('app:openThread', ({ threadId }) => {
    const s = useStore.getState()
    s.setView('mail')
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
  // App-menu "Search" (Cmd+F) — focus the header search input.
  useIpcEvent('app:focusSearch', () => {
    const el = document.getElementById(SEARCH_INPUT_ID)
    if (el instanceof HTMLInputElement) {
      el.focus()
      el.select()
    }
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
        else if (s.companionFull) s.setCompanionFull(false)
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

  const windowClass =
    'window' + (companionFull ? ' comp-full' : '') + (sidebarPinned ? ' sidebar-pinned' : '')
  // Settings/Nudges take over the content area as full pages; the floating Companion steps aside.
  const pageOpen = settingsOpen || nudgesOpen

  return (
    <div className={windowClass}>
      <TitleBar />
      {settingsOpen ? (
        <SettingsPage />
      ) : nudgesOpen ? (
        <NudgesPage />
      ) : briefMode && !searchActive ? (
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
      <aside className={'companion' + (companionOpen && !pageOpen ? '' : ' hidden')}>
        <CompanionPane />
      </aside>
      <SidebarDrawer />
      <CommandPalette />
      <ShortcutsOverlay />
      <ComposeOverlay />
      <ToastStack />
      <ModelDownloadBanner />
    </div>
  )
}
