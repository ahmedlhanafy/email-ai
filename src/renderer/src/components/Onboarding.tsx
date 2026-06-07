import { useStore } from '../store'
import type { ProviderFamily } from '@shared/domain/model'

const cardStyle: React.CSSProperties = {
  width: 440,
  maxWidth: 'calc(100% - 64px)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 14,
  boxShadow: '0 24px 70px rgba(0,0,0,.16)',
  padding: '34px 32px 30px',
  textAlign: 'center'
}

const titleStyle: React.CSSProperties = {
  fontFamily: 'var(--serif)',
  fontSize: 26,
  fontWeight: 500,
  color: 'var(--ink)',
  marginBottom: 10
}

const subStyle: React.CSSProperties = {
  fontFamily: 'var(--serif)',
  fontSize: 13.5,
  color: 'var(--gray-1)',
  lineHeight: 1.6,
  marginBottom: 26
}

const providerBtn = (busy: boolean): React.CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 10,
  width: '100%',
  padding: '12px 16px',
  fontFamily: 'var(--sans)',
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 10,
  cursor: busy ? 'default' : 'pointer',
  opacity: busy ? 0.55 : 1,
  transition: 'border-color .15s, background .15s'
})

const providers: Array<{ family: ProviderFamily; label: string; glyph: string }> = [
  { family: 'google', label: 'Continue with Google', glyph: 'G' },
  { family: 'microsoft', label: 'Continue with Outlook', glyph: 'O' }
]

export function Onboarding(): JSX.Element {
  const addingAccount = useStore((s) => s.addingAccount)
  const accountError = useStore((s) => s.accountError)
  const addAccount = useStore((s) => s.addAccount)

  return (
    <div
      className="window"
      style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'row' }}
    >
      <div style={cardStyle}>
        <div style={titleStyle}>Welcome.</div>
        <div style={subStyle}>
          Connect a mailbox to get started. Your mail stays on this device.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {providers.map((p, i) => {
            const busy = addingAccount !== null
            const active = addingAccount === p.family
            return (
              <button
                key={p.family}
                type="button"
                autoFocus={i === 0}
                disabled={busy}
                style={providerBtn(busy)}
                onClick={() => void addAccount(p.family)}
                onMouseEnter={(e) => {
                  if (!busy) e.currentTarget.style.borderColor = 'var(--ink)'
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = 'var(--line)'
                }}
              >
                <span
                  style={{
                    fontFamily: 'var(--sans)',
                    fontWeight: 600,
                    color: 'var(--gray-1)'
                  }}
                >
                  {p.glyph}
                </span>
                {active ? 'Signing in…' : p.label}
              </button>
            )
          })}
        </div>

        {accountError ? (
          <div className="set-status-bad" style={{ marginTop: 18, fontSize: 12.5, color: 'var(--danger)' }}>
            {accountError}
          </div>
        ) : null}
      </div>
    </div>
  )
}
