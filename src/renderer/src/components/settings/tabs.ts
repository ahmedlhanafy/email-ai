export type SettingsTab = 'general' | 'accounts' | 'notifications' | 'ai' | 'labels'

// General (appearance + sync + updates) leads, then Accounts and Notifications, then a single AI tab
// that bundles providers (keys + Ollama URL), per-role model routing (Agent / Writer / Small), the
// Writer's editable system prompt, and a live status block.
export const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'ai', label: 'AI' },
  { id: 'labels', label: 'Labels' }
]
