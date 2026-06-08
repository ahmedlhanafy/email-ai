// Thin barrel: this file used to bundle the Settings sections, the keyboard ShortcutsOverlay, and
// the NudgesPage. Those now live in focused files; the re-exports below keep existing importers
// (SettingsDialog.tsx, App.tsx, NudgesPopover.tsx) working unchanged.

export { SETTINGS_TABS, type SettingsTab } from './settings/tabs'
export { AccountsSection } from './settings/AccountsSection'
export { AppearanceSection } from './settings/AppearanceSection'
export { NotificationsSection } from './settings/NotificationsSection'
export { GeneralSection } from './settings/GeneralSection'
export { AiSettingsSection } from './settings/AiSettingsSection'
export { AiLabelsSection } from './settings/AiLabelsSection'
export { ShortcutsOverlay } from './ShortcutsOverlay'
export { NudgesPage } from './NudgesPage'
