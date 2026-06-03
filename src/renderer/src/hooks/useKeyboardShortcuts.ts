import { useEffect, useRef } from 'react'
import { useStore, visibleThreads } from '../store'
import { replyPrefill, replyAllPrefill, forwardPrefill } from '../components/util'
import { SNOOZE_PRESETS } from '../components/snooze'
import { invoke } from '../ipc/client'
import { SEARCH_INPUT_ID } from '../components/TitleBar'
import type { ThreadId } from '@shared/domain/ids'

/** True when focus is in a text input/textarea/contenteditable — shortcuts must yield to typing. */
function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  )
}

/**
 * App-wide keyboard layer for the mail view. Active only when the user is NOT typing in a field and
 * no blocking overlay (compose / cmd-k / settings / nudges) owns the keyboard. Cmd-K and Escape are
 * handled in App.tsx; this hook owns the single-key triage/navigation verbs.
 *
 * j/k move selection · Enter|o open · e archive · # trash · r reply · a reply-all · f forward
 * x toggle-select · u mark unread · s star · c compose · / focus search (open cmd-k) · g i go inbox
 * ? toggle the shortcuts cheat-sheet.
 */
export function useKeyboardShortcuts(): void {
  // `g` is a chord leader (g then i = go inbox). Track the pending leader with a short TTL.
  const chord = useRef<{ key: string; at: number } | null>(null)

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const s = useStore.getState()

      // Yield entirely while typing, composing, or a modal overlay is up.
      if (isTyping(e.target)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (s.compose || s.cmdkOpen || s.settingsOpen || s.nudgesOpen || s.sidebarOpen) return

      const key = e.key
      // `?` (shift+/) toggles the cheat-sheet from anywhere in the mail view.
      if (key === '?') {
        e.preventDefault()
        s.setShortcuts(!s.shortcutsOpen)
        return
      }
      if (s.shortcutsOpen) return

      // In the dedicated search view the inbox isn't shown — only `/` (re-focus search) applies; the
      // triage/navigation verbs below operate on the inbox listing.
      if (s.search.active) {
        if (key === '/') {
          e.preventDefault()
          const el = document.getElementById(SEARCH_INPUT_ID)
          if (el instanceof HTMLInputElement) {
            el.focus()
            el.select()
          }
        }
        return
      }

      const vis = visibleThreads(s)
      const curId = s.selectedThreadId
      const curIdx = curId ? vis.findIndex((t) => t.id === curId) : -1

      const moveTo = (idx: number): void => {
        const t = vis[idx]
        if (t) void s.selectThread(t.id, false)
      }

      // ---- g-chord (g then i -> inbox) ----
      const now = Date.now()
      if (chord.current && now - chord.current.at > 900) chord.current = null
      if (chord.current?.key === 'g') {
        chord.current = null
        if (key.toLowerCase() === 'i') {
          e.preventDefault()
          void s.setFolder('inbox')
          return
        }
        // fall through: not a recognized chord completion
      }
      if (key.toLowerCase() === 'g') {
        chord.current = { key: 'g', at: now }
        return
      }

      switch (key) {
        case 'j': {
          e.preventDefault()
          moveTo(curIdx < 0 ? 0 : Math.min(curIdx + 1, vis.length - 1))
          return
        }
        case 'k': {
          e.preventDefault()
          moveTo(curIdx < 0 ? 0 : Math.max(curIdx - 1, 0))
          return
        }
        case 'Enter':
        case 'o': {
          if (curId) {
            e.preventDefault()
            void s.selectThread(curId)
          }
          return
        }
        case 'e': {
          if (curId) {
            e.preventDefault()
            void s.archiveThread(curId)
          }
          return
        }
        case '#': {
          if (curId) {
            e.preventDefault()
            void s.trashThread(curId)
          }
          return
        }
        case 'b': {
          // Boomerang: quick-snooze the current thread to the default preset (Tomorrow 9am). The
          // toolbar/row Snooze buttons offer the full preset menu.
          if (curId) {
            e.preventDefault()
            const tomorrow = SNOOZE_PRESETS.find((p) => p.key === 'tomorrow')?.at(new Date())
            if (tomorrow != null) {
              if (s.snoozedView) void s.unsnoozeThread(curId)
              else void s.snoozeThread(curId, tomorrow)
            }
          }
          return
        }
        case 'x': {
          if (curId) {
            e.preventDefault()
            s.toggleSelect(curId)
          }
          return
        }
        case 'u': {
          if (curId) {
            e.preventDefault()
            void s.markThreadRead(curId, false)
          }
          return
        }
        case 's': {
          if (curId) {
            e.preventDefault()
            const starred = s.detail?.thread.id === curId ? isThreadStarred(s) : false
            void s.starThread(curId, !starred)
          }
          return
        }
        case 'c': {
          e.preventDefault()
          s.openCompose('new')
          return
        }
        case '/': {
          // Focus the header search bar (search-as-you-type). Cmd-K remains for navigation.
          e.preventDefault()
          const el = document.getElementById(SEARCH_INPUT_ID)
          if (el instanceof HTMLInputElement) {
            el.focus()
            el.select()
          }
          return
        }
        case 'r':
        case 'a':
        case 'f': {
          void replyForward(key, curId)
          e.preventDefault()
          return
        }
        default:
          return
      }
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
}

/** Whether every message in the open thread is starred (best-effort signal for the `s` toggle). */
function isThreadStarred(s: ReturnType<typeof useStore.getState>): boolean {
  const msgs = s.detail?.messages ?? []
  return msgs.length > 0 && msgs.every((m) => m.isStarred)
}

/**
 * Open the composer in reply/reply-all/forward for the selected thread's latest message. The detail
 * may not be loaded yet (selection without open), so fetch the thread when needed.
 */
async function replyForward(key: 'r' | 'a' | 'f', threadId: ThreadId | null): Promise<void> {
  if (!threadId) return
  const s = useStore.getState()
  let detail = s.detail && s.detail.thread.id === threadId ? s.detail : null
  if (!detail) {
    try {
      detail = await invoke('mail:getThread', { threadId })
    } catch {
      return
    }
  }
  const last = detail.messages[detail.messages.length - 1]
  if (!last) return
  const subject = detail.thread.subject || '(no subject)'
  if (key === 'r') {
    s.openCompose('reply', replyPrefill(last, subject))
  } else if (key === 'a') {
    const mine = s.accounts.find((a) => a.id === last.accountId)?.aliases ?? []
    s.openCompose('reply', replyAllPrefill(last, subject, mine))
  } else {
    // Forward without re-fetching attachment bytes from the keyboard path; the composer lets the
    // user re-attach. (DetailPane's Forward button carries the bytes.)
    s.openCompose('forward', forwardPrefill(last, subject, []))
  }
}
