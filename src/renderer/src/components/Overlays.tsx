import { useStore } from '../store'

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

export function SettingsOverlay(): JSX.Element | null {
  const settingsOpen = useStore((s) => s.settingsOpen)
  const aiStatus = useStore((s) => s.aiStatus)
  const accounts = useStore((s) => s.accounts)
  const setSettings = useStore((s) => s.setSettings)

  if (!settingsOpen) return null

  return (
    <>
      <div className="scrim show" style={{ zIndex: 90 }} onClick={() => setSettings(false)}></div>
      <div style={cardStyle}>
        <div style={titleStyle}>Settings</div>

        <div style={{ fontSize: 13.5, color: 'var(--ink-2)', lineHeight: 1.8 }}>
          <div
            style={{
              fontSize: 10.5,
              letterSpacing: '.14em',
              textTransform: 'uppercase',
              color: 'var(--gray-2)',
              marginBottom: 8
            }}
          >
            AI status
          </div>
          {aiStatus ? (
            <>
              <div>
                Embed model: <b>{aiStatus.embedModel}</b>
              </div>
              <div>
                Embed backend: <b>{aiStatus.embedBackend}</b>
              </div>
              <div>
                Embed dim: <b>{aiStatus.embedDim}</b>
              </div>
              <div>
                Chat model: <b>{aiStatus.chatModel ?? '—'}</b>
              </div>
              <div>
                Chat available: <b>{aiStatus.chatAvailable ? 'yes' : 'no'}</b>
              </div>
            </>
          ) : (
            <div>Loading…</div>
          )}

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
            <div key={a.id}>
              <b>{a.displayName}</b> · {a.email}
            </div>
          ))}
        </div>

        <span style={closeStyle} onClick={() => setSettings(false)}>
          Close
        </span>
      </div>
    </>
  )
}

export function NudgesOverlay(): JSX.Element | null {
  const nudgesOpen = useStore((s) => s.nudgesOpen)
  const nudges = useStore((s) => s.nudges)
  const reminders = useStore((s) => s.reminders)
  const setNudges = useStore((s) => s.setNudges)
  const dismissNudge = useStore((s) => s.dismissNudge)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)

  if (!nudgesOpen) return null

  const pendingReminders = reminders.filter((r) => r.status === 'pending')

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
              style={{
                padding: '12px 0',
                borderBottom: '1px solid var(--line-soft)'
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{n.title}</div>
              <div style={{ fontSize: 13, color: 'var(--gray-1)', marginTop: 3 }}>{n.detail}</div>
              <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 12.5 }}>
                {n.threadId ? (
                  <span
                    style={{ cursor: 'pointer', color: 'var(--ink)' }}
                    onClick={() => {
                      const id = n.threadId
                      if (id) void openThreadAndSurface(id)
                      setNudges(false)
                    }}
                  >
                    Open
                  </span>
                ) : null}
                <span
                  style={{ cursor: 'pointer', color: 'var(--gray-1)' }}
                  onClick={() => void dismissNudge(n.id)}
                >
                  Dismiss
                </span>
              </div>
            </div>
          ))
        )}

        {pendingReminders.length > 0 ? (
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
            {pendingReminders.map((r) => (
              <div key={r.id} style={{ fontSize: 13, color: 'var(--ink-2)', padding: '5px 0' }}>
                <b>{r.title}</b> · {new Date(r.dueAt).toLocaleString()}
              </div>
            ))}
          </>
        ) : null}

        <span style={closeStyle} onClick={() => setNudges(false)}>
          Close
        </span>
      </div>
    </>
  )
}
