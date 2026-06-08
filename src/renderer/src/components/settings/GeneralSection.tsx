import { useStore } from '../../store'
import type { SettingsView } from '@shared/domain/settings'
import { addBtnStyle, SectionLoading } from './shared'

/** The rolling default labeling cutoff shown when no date is pinned: today minus 3 months. */
function defaultLabelSince(): number {
  const d = new Date()
  d.setMonth(d.getMonth() - 3)
  return d.getTime()
}

/** epoch ms -> "YYYY-MM-DD" in LOCAL time, for a <input type="date"> value. */
function msToDateInput(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** "YYYY-MM-DD" -> epoch ms at LOCAL midnight, or null if unparseable. */
function dateInputToMs(v: string): number | null {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return null
  const ms = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  return Number.isFinite(ms) ? ms : null
}

/** General: sync window + app updates. (Provider mock/real is a deploy knob — the PROVIDER_MODE env
 *  var — not a user setting. Ollama backend config lives in the AI Setup tab.) */
export function GeneralSection({ settings }: { settings: SettingsView | null }): JSX.Element {
  const saveSettings = useStore((s) => s.saveSettings)
  const settingsBusy = useStore((s) => s.settingsBusy)
  const checkForUpdates = useStore((s) => s.checkForUpdates)

  if (!settings) return <SectionLoading title="General" />

  return (
    <section className="set-section">
      <div className="set-h">Labeling &amp; updates</div>
      <div className="set-field">
        <label className="set-label" htmlFor="label-since">
          Auto-label mail since
        </label>
        <input
          id="label-since"
          type="date"
          className="set-input"
          value={msToDateInput(settings.labelSince ?? defaultLabelSince())}
          max={msToDateInput(Date.now())}
          disabled={settingsBusy}
          onChange={(e) => {
            const ms = dateInputToMs(e.target.value)
            if (ms !== null) void saveSettings({ labelSince: ms })
          }}
        />
        <div className="set-hint">
          All mail is always synced. Mail older than this date isn’t AI-labeled. Defaults to the last
          3 months.
        </div>
      </div>
      <div className="set-field" style={{ marginTop: 14 }}>
        <label className="set-check">
          <input
            type="checkbox"
            checked={settings.autoSuggestReplies ?? true}
            onChange={(e) => void saveSettings({ autoSuggestReplies: e.target.checked })}
          />
          Auto-draft replies for action-needed mail
        </label>
        <div className="set-hint">
          When you open a thread awaiting your reply, an editable AI draft appears inline above it.
        </div>
      </div>
      <div className="set-field" style={{ marginTop: 14, marginBottom: 0 }}>
        <button type="button" style={addBtnStyle} onClick={() => void checkForUpdates()}>
          Check for updates
        </button>
        <div className="set-hint">Updates apply only to the installed app.</div>
      </div>
    </section>
  )
}
