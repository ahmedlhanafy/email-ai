import { useState } from 'react'
import { useStore } from '../store'
import type { ProviderFamily } from '@shared/domain/model'
import type { NudgeKind } from '@shared/domain/reminders'
import type { ThreadId } from '@shared/domain/ids'
import type { ChatProvider } from '@shared/domain/ai'

const cardStyle: React.CSSProperties = {
  position: 'absolute',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  width: 460,
  maxWidth: 'calc(100% - 64px)',
  maxHeight: 'calc(100% - 96px)',
  overflowY: 'auto',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 14,
  boxShadow: '0 28px 80px rgba(0,0,0,.28)',
  padding: '26px 28px',
  zIndex: 91
}

const titleStyle: React.CSSProperties = {
  fontFamily: 'var(--serif)',
  fontSize: 21,
  fontWeight: 500,
  marginBottom: 16
}

const closeStyle: React.CSSProperties = {
  fontSize: 12.5,
  color: 'var(--gray-1)',
  cursor: 'pointer',
  marginTop: 22,
  display: 'inline-block'
}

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
  const accounts = useStore((s) => s.accounts)
  const addingAccount = useStore((s) => s.addingAccount)
  const accountError = useStore((s) => s.accountError)
  const addAccount = useStore((s) => s.addAccount)
  const removeAccount = useStore((s) => s.removeAccount)
  const setSettings = useStore((s) => s.setSettings)

  if (!settingsOpen) return null

  const busy = addingAccount !== null

  return (
    <>
      <div className="scrim show" style={{ zIndex: 90 }} onClick={() => setSettings(false)}></div>
      <div style={cardStyle}>
        <div style={titleStyle}>Settings</div>

        <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.8 }}>
          <AiSettingsSection />

          <div
            style={{
              fontSize: 10.5,
              letterSpacing: '.14em',
              textTransform: 'uppercase',
              color: 'var(--gray-2)',
              margin: '18px 0 8px'
            }}
          >
            Accounts
          </div>
          {accounts.map((a) => (
            <div
              key={a.id}
              style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between' }}
            >
              <span>
                <b>{a.displayName}</b> · {a.email}
              </span>
              <span
                style={{
                  fontSize: 12,
                  color: busy ? 'var(--gray-2)' : 'var(--gray-1)',
                  cursor: busy ? 'default' : 'pointer',
                  marginLeft: 12
                }}
                onClick={() => {
                  if (busy) return
                  if (window.confirm(`Remove ${a.email}? Its mail will be deleted from this device.`))
                    void removeAccount(a.id)
                }}
              >
                Remove
              </span>
            </div>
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
            <div style={{ marginTop: 10, fontSize: 12, color: '#b3261e' }}>{accountError}</div>
          ) : null}
        </div>

        <span style={closeStyle} onClick={() => setSettings(false)}>
          Close
        </span>
      </div>
    </>
  )
}

const sectionLabelStyle: React.CSSProperties = {
  fontSize: 10.5,
  letterSpacing: '.14em',
  textTransform: 'uppercase',
  color: 'var(--gray-2)',
  marginBottom: 8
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
    <div style={{ marginBottom: 4 }}>
      <div style={sectionLabelStyle}>AI · chat provider</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
        <select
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
              value={model}
              placeholder="Model id"
              disabled={busy}
              onChange={(e) => setModel(e.target.value)}
              style={aiInputStyle}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="password"
                value={key}
                placeholder={keyConfigured ? 'Replace API key…' : 'Paste API key…'}
                disabled={busy}
                autoComplete="off"
                onChange={(e) => setKey(e.target.value)}
                style={{ ...aiInputStyle, flex: 1 }}
              />
              {keyConfigured ? (
                <span style={{ fontSize: 12, color: '#1a7f37', whiteSpace: 'nowrap' }}>key set ✓</span>
              ) : (
                <span style={{ fontSize: 12, color: 'var(--gray-2)', whiteSpace: 'nowrap' }}>no key</span>
              )}
            </div>
            {keyConfigured ? (
              <span
                style={{ fontSize: 11.5, color: 'var(--gray-1)', cursor: busy ? 'default' : 'pointer' }}
                onClick={() => {
                  if (!busy) void onClearKey()
                }}
              >
                Clear stored key
              </span>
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

      <div style={sectionLabelStyle}>AI status</div>
      {aiStatus ? (
        <>
          <div>
            Active provider: <b>{aiStatus.chatProvider}</b>
          </div>
          <div>
            Chat model: <b>{aiStatus.chatModel ?? '—'}</b>
          </div>
          <div>
            Chat available:{' '}
            <b style={{ color: aiStatus.chatAvailable ? '#1a7f37' : '#b3261e' }}>
              {aiStatus.chatAvailable ? 'yes' : 'no'}
            </b>
          </div>
          <div>
            Streaming: <b>{aiStatus.supportsStreaming ? 'yes' : 'no'}</b>
          </div>
          <div>
            Embed model: <b>{aiStatus.embedModel}</b> ({aiStatus.embedBackend}, {aiStatus.embedDim}d)
          </div>
        </>
      ) : (
        <div>Loading…</div>
      )}
    </div>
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
    <>
      <div className="scrim show" style={{ zIndex: 90 }} onClick={() => setShortcuts(false)}></div>
      <div style={cardStyle}>
        <div style={titleStyle}>Keyboard shortcuts</div>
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
        <span style={closeStyle} onClick={() => setShortcuts(false)}>
          Close
        </span>
      </div>
    </>
  )
}

const NUDGE_KIND_LABEL: Record<NudgeKind, string> = {
  reminder_due: 'Reminder',
  awaiting_reply_stale: 'Awaiting reply',
  unanswered_important: 'Unanswered',
  action_needed: 'Action needed',
  snooze_returned: 'Back in Inbox'
}

const actionStyle: React.CSSProperties = { cursor: 'pointer', color: 'var(--ink)' }
const mutedActionStyle: React.CSSProperties = { cursor: 'pointer', color: 'var(--gray-1)' }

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
    <>
      <div className="scrim show" style={{ zIndex: 90 }} onClick={() => setNudges(false)}></div>
      <div style={cardStyle}>
        <div style={titleStyle}>Nudges</div>

        {nudges.length === 0 ? (
          <div style={{ fontSize: 13.5, color: 'var(--gray-1)' }}>Nothing needs you right now.</div>
        ) : (
          nudges.map((n) => (
            <div
              key={n.id}
              style={{ padding: '12px 0', borderBottom: '1px solid var(--line-soft)' }}
            >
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
              <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12.5 }}>
                {n.threadId ? (
                  <span style={actionStyle} onClick={() => openThread(n.threadId)}>
                    Open thread
                  </span>
                ) : null}
                <span style={mutedActionStyle} onClick={() => void dismissNudge(n.id)}>
                  Dismiss
                </span>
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
                <div
                  key={r.id}
                  style={{ padding: '10px 0', borderBottom: '1px solid var(--line-soft)' }}
                >
                  <div style={{ fontSize: 13, color: 'var(--ink-2)' }}>
                    <b>{r.title}</b> · {new Date(r.dueAt).toLocaleString()}
                    {fired ? (
                      <span style={{ marginLeft: 8, color: 'var(--gray-2)', fontSize: 11.5 }}>
                        fired
                      </span>
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', gap: 16, marginTop: 7, fontSize: 12.5 }}>
                    {r.threadId ? (
                      <span style={actionStyle} onClick={() => openThread(r.threadId)}>
                        Open thread
                      </span>
                    ) : null}
                    <span style={actionStyle} onClick={() => void completeReminder(r.id)}>
                      Complete
                    </span>
                    <span
                      style={mutedActionStyle}
                      onClick={() => {
                        // Reschedule the reminder: +1h default, or a custom local datetime.
                        const next = promptReminderSnooze()
                        if (next != null) void snoozeReminder(r.id, next)
                      }}
                    >
                      Snooze
                    </span>
                  </div>
                </div>
              )
            })}
          </>
        ) : null}

        <span style={closeStyle} onClick={() => setNudges(false)}>
          Close
        </span>
      </div>
    </>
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
