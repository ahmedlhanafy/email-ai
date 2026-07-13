import { useState } from 'react'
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

const demoBtn: React.CSSProperties = {
  marginTop: 4,
  width: '100%',
  padding: '11px 16px',
  fontFamily: 'var(--sans)',
  fontSize: 13,
  fontWeight: 500,
  color: 'var(--gray-1)',
  background: 'transparent',
  border: '1px dashed var(--line)',
  borderRadius: 10,
  cursor: 'pointer'
}

const dividerRow: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  margin: '18px 0 14px',
  color: 'var(--gray-2)',
  fontSize: 11.5,
  fontFamily: 'var(--sans)',
  letterSpacing: 0.4,
  textTransform: 'uppercase'
}

const personaCard = (busy: boolean): React.CSSProperties => ({
  display: 'block',
  width: '100%',
  textAlign: 'left',
  padding: '12px 14px',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 10,
  cursor: busy ? 'default' : 'pointer',
  opacity: busy ? 0.55 : 1,
  transition: 'border-color .15s'
})

function ProviderHome({
  addingAccount,
  addAccount,
  onDemo,
  hasDemo
}: {
  addingAccount: ProviderFamily | null
  addAccount: (f: ProviderFamily) => void
  onDemo: () => void
  hasDemo: boolean
}): JSX.Element {
  return (
    <>
      <div style={titleStyle}>Welcome.</div>
      <div style={subStyle}>Connect a mailbox to get started. Your mail stays on this device.</div>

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
              <span style={{ fontFamily: 'var(--sans)', fontWeight: 600, color: 'var(--gray-1)' }}>
                {p.glyph}
              </span>
              {active ? 'Signing in…' : p.label}
            </button>
          )
        })}
      </div>

      {hasDemo ? (
        <>
          <div style={dividerRow}>
            <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
            or
            <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
          </div>
          <button type="button" style={demoBtn} onClick={onDemo}>
            Explore a demo account →
          </button>
        </>
      ) : null}
    </>
  )
}

function DemoChooser({ onBack }: { onBack: () => void }): JSX.Element {
  const personas = useStore((s) => s.demoPersonas)
  const creatingDemo = useStore((s) => s.creatingDemo)
  const createDemoAccount = useStore((s) => s.createDemoAccount)
  const busy = creatingDemo !== null

  return (
    <>
      <div style={titleStyle}>Pick a demo persona.</div>
      <div style={subStyle}>
        Opens a fully seeded inbox so you can explore the app. Nothing is sent or connected — only the
        mail is mocked; every AI feature runs for real.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {personas.map((p) => {
          const active = creatingDemo === p.id
          return (
            <button
              key={p.id}
              type="button"
              disabled={busy}
              style={personaCard(busy)}
              onClick={() => void createDemoAccount(p.id)}
              onMouseEnter={(e) => {
                if (!busy) e.currentTarget.style.borderColor = 'var(--ink)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'var(--line)'
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8
                }}
              >
                <span style={{ fontFamily: 'var(--sans)', fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>
                  {p.label}
                </span>
                <span style={{ fontFamily: 'var(--sans)', fontSize: 11, color: 'var(--gray-2)' }}>
                  {active ? 'Opening…' : p.family === 'google' ? 'Gmail' : 'Outlook'}
                </span>
              </div>
              <div style={{ fontFamily: 'var(--serif)', fontSize: 12.5, color: 'var(--gray-1)', marginTop: 4, lineHeight: 1.5 }}>
                {p.blurb}
              </div>
            </button>
          )
        })}
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={onBack}
        style={{ ...demoBtn, border: 'none', marginTop: 14, color: 'var(--gray-2)' }}
      >
        ← Back
      </button>
    </>
  )
}

export function Onboarding(): JSX.Element {
  const addingAccount = useStore((s) => s.addingAccount)
  const accountError = useStore((s) => s.accountError)
  const addAccount = useStore((s) => s.addAccount)
  const demoPersonas = useStore((s) => s.demoPersonas)
  const [view, setView] = useState<'home' | 'demo'>('home')

  return (
    <div
      className="window"
      style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'row' }}
    >
      <div style={cardStyle}>
        {view === 'home' ? (
          <ProviderHome
            addingAccount={addingAccount}
            addAccount={(f) => void addAccount(f)}
            onDemo={() => setView('demo')}
            hasDemo={demoPersonas.length > 0}
          />
        ) : (
          <DemoChooser onBack={() => setView('home')} />
        )}

        {accountError ? (
          <div className="set-status-bad" style={{ marginTop: 18, fontSize: 12.5, color: 'var(--danger)' }}>
            {accountError}
          </div>
        ) : null}
      </div>
    </div>
  )
}
