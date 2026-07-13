import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import type { ProviderFamily } from '@shared/domain/model'
import type { AccountId } from '@shared/domain/ids'
import { addBtnStyle } from './shared'

const addProviders: Array<{ family: ProviderFamily; label: string }> = [
  { family: 'google', label: 'Add Google' },
  { family: 'microsoft', label: 'Add Outlook' }
]

/** Accounts + per-account signature editor. */
export function AccountsSection(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const addingAccount = useStore((s) => s.addingAccount)
  const accountError = useStore((s) => s.accountError)
  const addAccount = useStore((s) => s.addAccount)
  const reconnectAccount = useStore((s) => s.reconnectAccount)
  const removeAccount = useStore((s) => s.removeAccount)
  const demoPersonas = useStore((s) => s.demoPersonas)
  const creatingDemo = useStore((s) => s.creatingDemo)
  const createDemoAccount = useStore((s) => s.createDemoAccount)

  const busy = addingAccount !== null || creatingDemo !== null

  return (
    <section className="set-section">
      <div className="set-h">Accounts</div>
      {accounts.map((a) => (
        <SignatureField key={a.id} accountId={a.id} displayName={a.displayName} email={a.email} signature={a.signature} busy={busy} onReconnect={() => {
          if (busy) return
          void reconnectAccount(a.id)
        }} onRemove={() => {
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

      {demoPersonas.length > 0 ? (
        <div style={{ marginTop: 16 }}>
          <div className="set-label" style={{ marginBottom: 6 }}>
            Or add a demo account
          </div>
          <div style={{ fontSize: 12, color: 'var(--gray-1)', lineHeight: 1.5, marginBottom: 8 }}>
            A seeded mailbox for demoing the app — nothing is sent or connected, but every AI feature
            runs for real. Coexists with your real accounts.
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {demoPersonas.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                title={p.blurb}
                style={{ ...addBtnStyle, opacity: busy ? 0.55 : 1, cursor: busy ? 'default' : 'pointer' }}
                onClick={() => void createDemoAccount(p.id)}
              >
                {creatingDemo === p.id ? 'Opening…' : p.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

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
  onReconnect,
  onRemove
}: {
  accountId: AccountId
  displayName: string
  email: string
  signature: string | null
  busy: boolean
  onReconnect: () => void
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
        <span style={{ display: 'flex', gap: 12 }}>
          <button
            type="button"
            className="btn-reset"
            disabled={busy}
            aria-label={`Reconnect account ${email}`}
            title="Re-sign-in (e.g. to grant new permissions) without losing synced mail"
            style={{ fontSize: 12, color: busy ? 'var(--gray-2)' : 'var(--gray-1)' }}
            onClick={onReconnect}
          >
            Reconnect
          </button>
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
        </span>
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
