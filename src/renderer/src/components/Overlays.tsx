import { useEffect, useState } from 'react'
import { useStore } from '../store'
import { ModalCard } from './ModalCard'
import type { ProviderFamily } from '@shared/domain/model'
import type { NudgeKind } from '@shared/domain/reminders'
import type { ThreadId, AccountId } from '@shared/domain/ids'
import type { ChatProvider } from '@shared/domain/ai'
import type { ThemePreference, SettingsView } from '@shared/domain/settings'

const addProviders: Array<{ family: ProviderFamily; label: string }> = [
  { family: 'google', label: 'Add Google' },
  { family: 'microsoft', label: 'Add Outlook' }
]

const addBtnStyle: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 12.5,
  fontWeight: 600,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 8,
  padding: '6px 12px',
  cursor: 'pointer'
}

export function SettingsOverlay(): JSX.Element | null {
  const settingsOpen = useStore((s) => s.settingsOpen)
  const setSettings = useStore((s) => s.setSettings)
  const settings = useStore((s) => s.settings)

  if (!settingsOpen) return null

  return (
    <ModalCard title="Settings" onClose={() => setSettings(false)} width={520}>
      <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
        <AccountsSection />
        <AppearanceSection settings={settings} />
        <NotificationsSection settings={settings} />
        <AiSettingsSection />
        <GeneralSection settings={settings} />
      </div>
    </ModalCard>
  )
}

/** Accounts + per-account signature editor. */
function AccountsSection(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const addingAccount = useStore((s) => s.addingAccount)
  const accountError = useStore((s) => s.accountError)
  const addAccount = useStore((s) => s.addAccount)
  const removeAccount = useStore((s) => s.removeAccount)

  const busy = addingAccount !== null

  return (
    <section className="set-section">
      <div className="set-h">Accounts</div>
      {accounts.map((a) => (
        <SignatureField key={a.id} accountId={a.id} displayName={a.displayName} email={a.email} signature={a.signature} busy={busy} onRemove={() => {
          if (busy) return
          if (window.confirm(`Remove ${a.email}? Its mail will be deleted from this device.`))
            void removeAccount(a.id)
        }} />
      ))}

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        {addProviders.map((p) => (
          <button
            key={p.family}
            type="button"
            disabled={busy}
            style={{ ...addBtnStyle, opacity: busy ? 0.55 : 1, cursor: busy ? 'default' : 'pointer' }}
            onClick={() => void addAccount(p.family)}
          >
            {addingAccount === p.family ? 'Signing in…' : p.label}
          </button>
        ))}
      </div>

      {accountError ? (
        <div className="set-status-bad" style={{ marginTop: 10, fontSize: 12 }}>
          {accountError}
        </div>
      ) : null}
    </section>
  )
}

/** One account: identity row + Remove button + a collapsible signature textarea. */
function SignatureField({
  accountId,
  displayName,
  email,
  signature,
  busy,
  onRemove
}: {
  accountId: AccountId
  displayName: string
  email: string
  signature: string | null
  busy: boolean
  onRemove: () => void
}): JSX.Element {
  const setSignature = useStore((s) => s.setSignature)
  const [draft, setDraft] = useState(signature ?? '')
  const [dirty, setDirty] = useState(false)

  // Re-seed when the upstream signature changes (e.g. after a save mirrors onto accounts).
  useEffect(() => {
    setDraft(signature ?? '')
    setDirty(false)
  }, [signature])

  return (
    <div style={{ padding: '10px 0', borderBottom: '1px solid var(--line-soft)' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <span>
          <b>{displayName}</b> · {email}
        </span>
        <button
          type="button"
          className="btn-reset"
          disabled={busy}
          aria-label={`Remove account ${email}`}
          style={{ fontSize: 12, color: busy ? 'var(--gray-2)' : 'var(--gray-1)' }}
          onClick={onRemove}
        >
          Remove
        </button>
      </div>
      <div className="set-field" style={{ marginTop: 8, marginBottom: 0 }}>
        <label className="set-label" htmlFor={`sig-${accountId}`}>
          Signature
        </label>
        <textarea
          id={`sig-${accountId}`}
          className="set-textarea"
          value={draft}
          placeholder="Added to the bottom of new messages…"
          onChange={(e) => {
            setDraft(e.target.value)
            setDirty(true)
          }}
        />
        {dirty ? (
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button
              type="button"
              style={addBtnStyle}
              onClick={() => {
                void setSignature(accountId, draft.trim() ? draft : null)
                setDirty(false)
              }}
            >
              Save signature
            </button>
            <button
              type="button"
              className="btn-reset"
              style={{ fontSize: 12, color: 'var(--gray-1)' }}
              onClick={() => {
                setDraft(signature ?? '')
                setDirty(false)
              }}
            >
              Cancel
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

const THEMES: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' }
]

/** Appearance: theme segmented control (System / Light / Dark). */
function AppearanceSection({ settings }: { settings: SettingsView | null }): JSX.Element {
  const saveSettings = useStore((s) => s.saveSettings)
  const theme = settings?.theme ?? 'system'

  return (
    <section className="set-section">
      <div className="set-h">Appearance</div>
      <div className="set-field" style={{ marginBottom: 0 }}>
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
    </section>
  )
}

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
function NotificationsSection({ settings }: { settings: SettingsView | null }): JSX.Element {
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

const PROVIDER_MODES: Array<{ value: 'mock' | 'real'; label: string }> = [
  { value: 'real', label: 'Real (Gmail / Outlook)' },
  { value: 'mock', label: 'Mock (seeded demo data)' }
]

/** General: provider mode + Ollama base URL/model (on-device chat backend). */
function GeneralSection({ settings }: { settings: SettingsView | null }): JSX.Element {
  const saveSettings = useStore((s) => s.saveSettings)
  const settingsBusy = useStore((s) => s.settingsBusy)
  const checkForUpdates = useStore((s) => s.checkForUpdates)
  // Local drafts for the free-text Ollama fields so we only persist on blur (not every keystroke).
  const [ollamaUrl, setOllamaUrl] = useState('')
  const [ollamaModel, setOllamaModel] = useState('')

  useEffect(() => {
    if (settings) {
      setOllamaUrl(settings.ollamaBaseUrl)
      setOllamaModel(settings.ollamaModel)
    }
  }, [settings])

  if (!settings) return <SectionLoading title="General" />

  return (
    <section className="set-section">
      <div className="set-h">General</div>
      <div className="set-field">
        <label className="set-label" htmlFor="provider-mode">
          Provider mode
        </label>
        <select
          id="provider-mode"
          className="set-select"
          value={settings.providerMode}
          disabled={settingsBusy}
          onChange={(e) => void saveSettings({ providerMode: e.target.value as 'mock' | 'real' })}
        >
          {PROVIDER_MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        <div className="set-hint">Applies to newly-added accounts.</div>
      </div>
      <div className="set-field">
        <label className="set-label" htmlFor="ollama-url">
          Ollama base URL
        </label>
        <input
          id="ollama-url"
          className="set-input"
          value={ollamaUrl}
          placeholder="http://localhost:11434"
          onChange={(e) => setOllamaUrl(e.target.value)}
          onBlur={() => {
            if (ollamaUrl !== settings.ollamaBaseUrl) void saveSettings({ ollamaBaseUrl: ollamaUrl })
          }}
        />
      </div>
      <div className="set-field" style={{ marginBottom: 0 }}>
        <label className="set-label" htmlFor="ollama-model">
          Ollama model
        </label>
        <input
          id="ollama-model"
          className="set-input"
          value={ollamaModel}
          placeholder="llama3.2"
          onChange={(e) => setOllamaModel(e.target.value)}
          onBlur={() => {
            if (ollamaModel !== settings.ollamaModel) void saveSettings({ ollamaModel: ollamaModel })
          }}
        />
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

function SectionLoading({ title }: { title: string }): JSX.Element {
  return (
    <section className="set-section">
      <div className="set-h">{title}</div>
      <div style={{ color: 'var(--gray-2)', fontSize: 12.5 }}>Loading…</div>
    </section>
  )
}

const aiInputStyle: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 13,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 8,
  padding: '6px 10px',
  outline: 'none',
  width: '100%'
}

const aiChatProviders: Array<{ value: ChatProvider; label: string }> = [
  { value: 'ollama', label: 'On-device (Ollama)' },
  { value: 'anthropic', label: 'Anthropic (cloud)' },
  { value: 'openai', label: 'OpenAI (cloud)' }
]

/** Suggested default models per cloud provider (editable). */
const DEFAULT_MODEL: Record<'anthropic' | 'openai', string> = {
  anthropic: 'claude-3-5-haiku-latest',
  openai: 'gpt-4o-mini'
}

/**
 * AI section of Settings: pick the chat provider, choose a model, and (for cloud providers) enter a
 * write-only API key. The key is NEVER displayed — only a "key set ✓" status sourced from
 * aiStatus.hasKey. Save persists via ai:setProvider / ai:setKey; Test re-probes via ai:status.
 */
function AiSettingsSection(): JSX.Element {
  const aiStatus = useStore((s) => s.aiStatus)
  const setAiProvider = useStore((s) => s.setAiProvider)
  const setAiKey = useStore((s) => s.setAiKey)
  const refreshAiStatus = useStore((s) => s.refreshAiStatus)
  const pushToast = useStore((s) => s.pushToast)

  // Local form state (provider/model are draft edits until Save; key is transient + write-only).
  const [provider, setProvider] = useState<ChatProvider>(aiStatus?.chatProvider ?? 'ollama')
  const [model, setModel] = useState<string>(aiStatus?.chatModel ?? '')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState(false)

  const isCloud = provider === 'anthropic' || provider === 'openai'
  const keyConfigured = isCloud && aiStatus ? aiStatus.hasKey[provider] : false

  const onPickProvider = (p: ChatProvider): void => {
    setProvider(p)
    setKey('')
    // Seed a sensible default model for cloud providers if the field is empty.
    if ((p === 'anthropic' || p === 'openai') && !model.trim()) setModel(DEFAULT_MODEL[p])
  }

  const onSave = async (): Promise<void> => {
    setBusy(true)
    try {
      if (isCloud && key.trim()) {
        await setAiKey(provider, key.trim())
        setKey('')
      }
      await setAiProvider(provider, isCloud ? model.trim() : undefined)
      const next = useStore.getState().aiStatus
      if (next) {
        setProvider(next.chatProvider)
        setModel(next.chatModel ?? '')
      }
      pushToast({
        level: next?.chatAvailable ? 'success' : 'info',
        message: next?.chatAvailable
          ? `AI ready · ${next.chatProvider}`
          : 'Saved — chat backend not reachable (using fallback)'
      })
    } catch (e) {
      pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const onClearKey = async (): Promise<void> => {
    if (!isCloud) return
    setBusy(true)
    try {
      await setAiKey(provider, '')
      setKey('')
      pushToast({ level: 'info', message: 'API key cleared' })
    } catch (e) {
      pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const onTest = async (): Promise<void> => {
    setTesting(true)
    try {
      await refreshAiStatus()
      const next = useStore.getState().aiStatus
      pushToast({
        level: next?.chatAvailable ? 'success' : 'error',
        message: next?.chatAvailable
          ? `Healthy · ${next.chatProvider}${next.chatModel ? ` (${next.chatModel})` : ''}`
          : 'Chat backend unreachable'
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="set-section">
      <div className="set-h">AI · chat provider</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
        <select
          aria-label="Chat provider"
          value={provider}
          disabled={busy}
          onChange={(e) => onPickProvider(e.target.value as ChatProvider)}
          style={{ ...aiInputStyle, cursor: busy ? 'default' : 'pointer' }}
        >
          {aiChatProviders.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>

        {isCloud ? (
          <>
            <input
              type="text"
              aria-label="Model id"
              value={model}
              placeholder="Model id"
              disabled={busy}
              onChange={(e) => setModel(e.target.value)}
              style={aiInputStyle}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="password"
                aria-label="API key"
                value={key}
                placeholder={keyConfigured ? 'Replace API key…' : 'Paste API key…'}
                disabled={busy}
                autoComplete="off"
                onChange={(e) => setKey(e.target.value)}
                style={{ ...aiInputStyle, flex: 1 }}
              />
              {keyConfigured ? (
                <span className="set-status-ok" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                  key set ✓
                </span>
              ) : (
                <span style={{ fontSize: 12, color: 'var(--gray-2)', whiteSpace: 'nowrap' }}>no key</span>
              )}
            </div>
            {keyConfigured ? (
              <button
                type="button"
                className="btn-reset"
                disabled={busy}
                style={{ fontSize: 11.5, color: 'var(--gray-1)' }}
                onClick={() => void onClearKey()}
              >
                Clear stored key
              </button>
            ) : null}
          </>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onSave()}
          style={{ ...addBtnStyle, opacity: busy ? 0.55 : 1, cursor: busy ? 'default' : 'pointer' }}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void onTest()}
          style={{ ...addBtnStyle, opacity: testing ? 0.55 : 1, cursor: testing ? 'default' : 'pointer' }}
        >
          {testing ? 'Testing…' : 'Test'}
        </button>
      </div>

      <div className="set-h">AI status</div>
      {aiStatus ? (
        <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.7 }}>
          <div>
            Active provider: <b>{aiStatus.chatProvider}</b>
          </div>
          <div>
            Chat model: <b>{aiStatus.chatModel ?? '—'}</b>
          </div>
          <div>
            Chat available:{' '}
            <b className={aiStatus.chatAvailable ? 'set-status-ok' : 'set-status-bad'}>
              {aiStatus.chatAvailable ? 'yes' : 'no'}
            </b>
          </div>
          <div>
            Streaming: <b>{aiStatus.supportsStreaming ? 'yes' : 'no'}</b>
          </div>
          <div>
            Embed model: <b>{aiStatus.embedModel}</b> ({aiStatus.embedBackend}, {aiStatus.embedDim}d)
          </div>
        </div>
      ) : (
        <div>Loading…</div>
      )}
    </section>
  )
}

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

const NUDGE_KIND_LABEL: Record<NudgeKind, string> = {
  reminder_due: 'Reminder',
  awaiting_reply_stale: 'Awaiting reply',
  unanswered_important: 'Unanswered',
  action_needed: 'Action needed',
  snooze_returned: 'Back in Inbox'
}

const actionStyle: React.CSSProperties = { color: 'var(--ink)', fontSize: 12.5 }
const mutedActionStyle: React.CSSProperties = { color: 'var(--gray-1)', fontSize: 12.5 }

export function NudgesOverlay(): JSX.Element | null {
  const nudgesOpen = useStore((s) => s.nudgesOpen)
  const nudges = useStore((s) => s.nudges)
  const reminders = useStore((s) => s.reminders)
  const setNudges = useStore((s) => s.setNudges)
  const dismissNudge = useStore((s) => s.dismissNudge)
  const completeReminder = useStore((s) => s.completeReminder)
  const snoozeReminder = useStore((s) => s.snoozeReminder)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)

  if (!nudgesOpen) return null

  // Show pending + snoozed (rescheduled); completed reminders fall off the list.
  const liveReminders = reminders.filter((r) => r.status !== 'done')

  const openThread = (threadId: ThreadId | null): void => {
    if (threadId) void openThreadAndSurface(threadId)
    setNudges(false)
  }

  return (
    <ModalCard title="Nudges" onClose={() => setNudges(false)}>
      {nudges.length === 0 ? (
        <div style={{ fontSize: 13.5, color: 'var(--gray-1)' }}>Nothing needs you right now.</div>
      ) : (
        nudges.map((n) => (
          <div key={n.id} style={{ padding: '12px 0', borderBottom: '1px solid var(--line-soft)' }}>
            <div
              style={{
                fontSize: 10,
                letterSpacing: '.12em',
                textTransform: 'uppercase',
                color: 'var(--gray-2)',
                marginBottom: 4
              }}
            >
              {NUDGE_KIND_LABEL[n.kind]}
            </div>
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{n.title}</div>
            <div style={{ fontSize: 13, color: 'var(--gray-1)', marginTop: 3 }}>{n.detail}</div>
            <div style={{ display: 'flex', gap: 16, marginTop: 8 }}>
              {n.threadId ? (
                <button type="button" className="btn-reset" style={actionStyle} onClick={() => openThread(n.threadId)}>
                  Open thread
                </button>
              ) : null}
              <button type="button" className="btn-reset" style={mutedActionStyle} onClick={() => void dismissNudge(n.id)}>
                Dismiss
              </button>
            </div>
          </div>
        ))
      )}

      {liveReminders.length > 0 ? (
        <>
          <div
            style={{
              fontSize: 10.5,
              letterSpacing: '.14em',
              textTransform: 'uppercase',
              color: 'var(--gray-2)',
              margin: '18px 0 8px'
            }}
          >
            Reminders
          </div>
          {liveReminders.map((r) => {
            const fired = r.firedAt != null
            return (
              <div key={r.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line-soft)' }}>
                <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>
                  <b>{r.title}</b> · {new Date(r.dueAt).toLocaleString()}
                  {fired ? (
                    <span style={{ marginLeft: 8, color: 'var(--gray-2)', fontSize: 11.5 }}>fired</span>
                  ) : null}
                </div>
                <div style={{ display: 'flex', gap: 16, marginTop: 7 }}>
                  {r.threadId ? (
                    <button type="button" className="btn-reset" style={actionStyle} onClick={() => openThread(r.threadId)}>
                      Open thread
                    </button>
                  ) : null}
                  <button type="button" className="btn-reset" style={actionStyle} onClick={() => void completeReminder(r.id)}>
                    Complete
                  </button>
                  <button
                    type="button"
                    className="btn-reset"
                    style={mutedActionStyle}
                    onClick={() => {
                      // Reschedule the reminder: +1h default, or a custom local datetime.
                      const next = promptReminderSnooze()
                      if (next != null) void snoozeReminder(r.id, next)
                    }}
                  >
                    Snooze
                  </button>
                </div>
              </div>
            )
          })}
        </>
      ) : null}
    </ModalCard>
  )
}

/** Prompt for a reminder reschedule. Returns epoch ms or null. Defaults to +1h on empty. */
function promptReminderSnooze(): number | null {
  const seed = new Date(Date.now() + 60 * 60 * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const seedStr = `${seed.getFullYear()}-${pad(seed.getMonth() + 1)}-${pad(seed.getDate())} ${pad(seed.getHours())}:${pad(seed.getMinutes())}`
  const raw = window.prompt('Remind again at (YYYY-MM-DD HH:MM, local):', seedStr)
  if (raw == null) return null
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/)
  if (!m) return null
  const t = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    0,
    0
  ).getTime()
  return Number.isFinite(t) && t > Date.now() ? t : null
}
