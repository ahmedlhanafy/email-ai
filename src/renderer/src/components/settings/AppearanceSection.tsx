import { useStore } from '../../store'
import type { ThemePreference, SettingsView } from '@shared/domain/settings'

const THEMES: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

/** Appearance: theme segmented control (System / Light / Dark). */
export function AppearanceSection({ settings }: { settings: SettingsView | null }): JSX.Element {
  const saveSettings = useStore((s) => s.saveSettings)
  const theme = settings?.theme ?? 'system'

  return (
    <section className="set-section">
      <div className="set-h">Appearance</div>
      <div className="set-field">
        <label className="set-label" id="theme-label">
          Theme
        </label>
        <div className="seg" role="group" aria-labelledby="theme-label">
          {THEMES.map((t) => (
            <button
              key={t.value}
              type="button"
              className={theme === t.value ? 'on' : ''}
              aria-pressed={theme === t.value}
              onClick={() => void saveSettings({ theme: t.value })}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="set-field" style={{ marginBottom: 0 }}>
        <label className="set-check">
          <input
            type="checkbox"
            checked={settings?.composeInNewWindow ?? false}
            onChange={(e) => void saveSettings({ composeInNewWindow: e.target.checked })}
          />
          Open new messages in a separate window
        </label>
      </div>
    </section>
  )
}
