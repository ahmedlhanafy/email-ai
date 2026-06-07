import './settings-dialog.css'
import { useRef, useState } from 'react'
import { useStore } from '../store'
import {
  SETTINGS_TABS,
  type SettingsTab,
  AccountsSection,
  AppearanceSection,
  NotificationsSection,
  AiSettingsSection,
  AiRoutingSection,
  AiLabelsSection,
  GeneralSection
} from './Overlays'

/**
 * Settings as a centered modal dialog over a dimmed scrim. Self-gates on `settingsOpen` (returns null
 * when closed) and closes via `setSettings(false)` — either the × button or a click on the scrim
 * backdrop. Esc is handled by the app-wide cascade in App.tsx, so no local key handler is needed.
 *
 * The body reproduces the same left-nav + content layout as the old full-page Settings, reusing the
 * exact section components exported from Overlays.tsx so behavior is identical.
 */
export function SettingsDialog(): JSX.Element | null {
  const settingsOpen = useStore((s) => s.settingsOpen)
  const setSettings = useStore((s) => s.setSettings)
  const settings = useStore((s) => s.settings)
  const [tab, setTab] = useState<SettingsTab>('accounts')
  const titleId = useRef(`settings-dialog-title-${Math.random().toString(36).slice(2)}`).current

  if (!settingsOpen) return null

  return (
    <div className="settings-dialog-scrim" onClick={() => setSettings(false)}>
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-dialog-head">
          <h2 id={titleId} className="settings-dialog-title">
            Settings
          </h2>
          <button
            type="button"
            className="btn-reset settings-dialog-close"
            aria-label="Close settings"
            onClick={() => setSettings(false)}
          >
            ×
          </button>
        </div>
        <div className="settings-dialog-body">
          <nav className="set-nav" aria-label="Settings sections">
            {SETTINGS_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={tab === t.id ? 'on' : ''}
                aria-current={tab === t.id ? 'page' : undefined}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          <div className="settings-dialog-content">
            {tab === 'accounts' ? <AccountsSection /> : null}
            {tab === 'appearance' ? <AppearanceSection settings={settings} /> : null}
            {tab === 'notifications' ? <NotificationsSection settings={settings} /> : null}
            {tab === 'ai' ? (
              <>
                <AiSettingsSection />
                <AiRoutingSection />
              </>
            ) : null}
            {tab === 'labels' ? <AiLabelsSection /> : null}
            {tab === 'general' ? <GeneralSection settings={settings} /> : null}
          </div>
        </div>
      </div>
    </div>
  )
}
