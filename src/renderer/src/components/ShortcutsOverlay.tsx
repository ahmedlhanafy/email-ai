import { useStore } from '../store'
import { ModalCard } from './ModalCard'

const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: 'j / k', label: 'Move selection down / up' },
  { keys: '↵ / o', label: 'Open conversation' },
  { keys: 'e', label: 'Archive' },
  { keys: '#', label: 'Trash' },
  { keys: 'b', label: 'Snooze (boomerang)' },
  { keys: 'x', label: 'Toggle select' },
  { keys: 'u', label: 'Mark unread' },
  { keys: 's', label: 'Star' },
  { keys: 'r', label: 'Reply' },
  { keys: 'a', label: 'Reply all' },
  { keys: 'f', label: 'Forward' },
  { keys: 'c', label: 'Compose' },
  { keys: '/', label: 'Search / ask' },
  { keys: 'g i', label: 'Go to Inbox' },
  { keys: '⌘K', label: 'Command palette' },
  { keys: '?', label: 'Toggle this cheat-sheet' },
  { keys: 'esc', label: 'Close / clear selection' }
]

export function ShortcutsOverlay(): JSX.Element | null {
  const shortcutsOpen = useStore((s) => s.shortcutsOpen)
  const setShortcuts = useStore((s) => s.setShortcuts)
  if (!shortcutsOpen) return null
  return (
    <ModalCard title="Keyboard shortcuts" onClose={() => setShortcuts(false)}>
      <div style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>
        {SHORTCUTS.map((sc) => (
          <div
            key={sc.keys}
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              padding: '6px 0',
              borderBottom: '1px solid var(--line-soft)'
            }}
          >
            <span style={{ color: 'var(--gray-1)' }}>{sc.label}</span>
            <kbd className="kbd">{sc.keys}</kbd>
          </div>
        ))}
      </div>
    </ModalCard>
  )
}
