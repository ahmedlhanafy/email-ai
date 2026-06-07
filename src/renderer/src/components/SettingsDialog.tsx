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
  AiLabelsSection,
  GeneralSection
} from './Overlays'
import { Tabs, TabList, Tab as TabBtn, TabPanel } from '../a11y/Tabs'
import { useFocusTrap } from '../a11y/useFocusTrap'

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
  const [tab, setTab] = useState<SettingsTab>('general')
  const titleId = useRef(`settings-dialog-title-${Math.random().toString(36).slice(2)}`).current
  // Focus the currently-selected tab button on open so the user immediately starts on the section
  // they care about (Arrow keys then walk the rail). The close × would be the default first
  // focusable, which dumps the user in the corner — not what they want.
  const trapRef = useFocusTrap<HTMLDivElement>(settingsOpen, () =>
    document.querySelector<HTMLElement>('.settings-dialog [role="tab"][aria-selected="true"]')
  )

  if (!settingsOpen) return null

  return (
    <div className="settings-dialog-scrim" onClick={() => setSettings(false)}>
      <div
        ref={trapRef}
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
          <Tabs value={tab} onChange={(v) => setTab(v as SettingsTab)} orientation="vertical">
            <TabList aria-label="Settings sections" className="set-nav">
              {SETTINGS_TABS.map((t) => (
                <TabBtn
                  key={t.id}
                  value={t.id}
                  className={tab === t.id ? 'on' : ''}
                >
                  {t.label}
                </TabBtn>
              ))}
            </TabList>
            <div className="settings-dialog-content">
              <TabPanel value="general">
                <AppearanceSection settings={settings} />
                <GeneralSection settings={settings} />
              </TabPanel>
              <TabPanel value="accounts">
                <AccountsSection />
              </TabPanel>
              <TabPanel value="notifications">
                <NotificationsSection settings={settings} />
              </TabPanel>
              <TabPanel value="ai">
                <AiSettingsSection />
              </TabPanel>
              <TabPanel value="labels">
                <AiLabelsSection />
              </TabPanel>
            </div>
          </Tabs>
        </div>
      </div>
    </div>
  )
}
