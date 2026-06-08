import { useStore } from '../../store'
import type { SettingsView } from '@shared/domain/settings'
import { SectionLoading } from './shared'

/** MINUTES-since-midnight <-> "HH:MM" for the quiet-hours time pickers. */
function minToHHMM(min: number): string {
  const m = ((min % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}
function hhmmToMin(v: string): number | null {
  const m = v.match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return null
  const h = Number(m[1])
  const mm = Number(m[2])
  if (h > 23 || mm > 59) return null
  return h * 60 + mm
}

/** Notifications: master toggle + quiet-hours window (sent WHOLE on every change). */
export function NotificationsSection({ settings }: { settings: SettingsView | null }): JSX.Element {
  const saveSettings = useStore((s) => s.saveSettings)
  if (!settings) return <SectionLoading title="Notifications" />
  const { notificationsEnabled, quietHours } = settings

  const patchQuiet = (next: Partial<typeof quietHours>): void => {
    // quietHours is replaced WHOLE — always send all three keys.
    void saveSettings({ quietHours: { ...quietHours, ...next } })
  }

  return (
    <section className="set-section">
      <div className="set-h">Notifications</div>
      <div className="set-field">
        <label className="set-check">
          <input
            type="checkbox"
            checked={notificationsEnabled}
            onChange={(e) => void saveSettings({ notificationsEnabled: e.target.checked })}
          />
          Show OS notifications
        </label>
      </div>
      <div className="set-field">
        <label className="set-check">
          <input
            type="checkbox"
            checked={quietHours.enabled}
            onChange={(e) => patchQuiet({ enabled: e.target.checked })}
          />
          Quiet hours
        </label>
        <div className="set-hint">Suppress notifications during this window (wraps past midnight).</div>
      </div>
      {quietHours.enabled ? (
        <div className="set-row" style={{ gap: 16 }}>
          <div className="set-field" style={{ flex: 1, marginBottom: 0 }}>
            <label className="set-label" htmlFor="quiet-start">
              From
            </label>
            <input
              id="quiet-start"
              type="time"
              className="set-input"
              value={minToHHMM(quietHours.start)}
              onChange={(e) => {
                const min = hhmmToMin(e.target.value)
                if (min !== null) patchQuiet({ start: min })
              }}
            />
          </div>
          <div className="set-field" style={{ flex: 1, marginBottom: 0 }}>
            <label className="set-label" htmlFor="quiet-end">
              To
            </label>
            <input
              id="quiet-end"
              type="time"
              className="set-input"
              value={minToHHMM(quietHours.end)}
              onChange={(e) => {
                const min = hhmmToMin(e.target.value)
                if (min !== null) patchQuiet({ end: min })
              }}
            />
          </div>
        </div>
      ) : null}
    </section>
  )
}
