import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import { invoke, useIpcEvent } from '../ipc/client'
import { ComposeOverlay } from './ComposeOverlay'

/**
 * Root for the detached compose window (renderer route '#compose'). This window renders ONLY a
 * full-window composer. It boots the minimal store state the composer needs (accounts so the From
 * row + sending work, settings so the theme matches), then waits for the main process to push the
 * 'compose:new' prefill into it (sent to THIS window only on did-finish-load). If nothing arrives
 * shortly after mount it falls back to an empty new compose so the user always sees a composer.
 *
 * The store's openCompose guards on window.__composeWindow (set in main.tsx before render), so a
 * compose opened here renders inline rather than recursing into yet another window.
 */
export function ComposeWindowRoot(): JSX.Element {
  const openCompose = useStore((s) => s.openCompose)
  const loadSettings = useStore((s) => s.loadSettings)
  const hydrateCompose = useStore((s) => s.hydrateCompose)
  const onAiChunk = useStore((s) => s.onAiChunk)
  const onAiDone = useStore((s) => s.onAiDone)
  // True once a 'compose:new' has been handled — gates the empty-compose fallback below.
  const receivedRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      // Accounts populate the From row and are required for send/saveDraft; settings applies the theme.
      const [accounts] = await Promise.all([
        invoke('mail:listAccounts', {}),
        loadSettings()
      ])
      if (cancelled) return
      useStore.setState({ accounts, ready: true })
      // If the prefill hasn't arrived shortly after boot, open an empty composer so the window is usable.
      setTimeout(() => {
        if (cancelled || receivedRef.current) return
        if (!useStore.getState().compose) openCompose('new')
      }, 400)
    })()
    return () => {
      cancelled = true
    }
  }, [openCompose, loadSettings])

  // The main process sends 'compose:new' to THIS window once it finishes loading (payload carries
  // EmailAddress[] arrays + bodyText). Handle it exactly like App.tsx does.
  useIpcEvent('compose:new', (p) => {
    receivedRef.current = true
    openCompose('new', {
      ...(p.to ? { to: p.to } : {}),
      ...(p.cc ? { cc: p.cc } : {}),
      ...(p.bcc ? { bcc: p.bcc } : {}),
      ...(p.subject !== undefined ? { subject: p.subject } : {}),
      ...(p.bodyText !== undefined ? { bodyText: p.bodyText } : {})
    })
  })

  // A draft popped back out into this window — restore its full in-progress state.
  useIpcEvent('compose:hydrate', (p) => {
    receivedRef.current = true
    hydrateCompose(p.state)
  })

  // The detached composer owns its own store, so it must subscribe to the same Writer stream as the
  // main renderer. Run IDs ensure broadcasts started by another window are ignored.
  useIpcEvent('ai:chunk', (p) => onAiChunk(p))
  useIpcEvent('ai:done', (p) => onAiDone(p))

  // Signal the main process that our compose handoff listeners above are now registered,
  // so it can flush this window's buffered prefill/hydrate. Declared AFTER those hooks so its effect
  // runs last — guaranteeing the listeners are attached before the payload is pushed, which closes the
  // 'did-finish-load'-before-React-mount race that would otherwise drop a popped-out draft.
  useEffect(() => {
    void invoke('compose:ready', {})
  }, [])

  return (
    <div style={{ height: '100vh', background: 'var(--paper)', color: 'var(--ink)' }}>
      <ComposeOverlay windowed />
    </div>
  )
}
