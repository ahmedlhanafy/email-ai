import { useStore } from '../store'

/**
 * Persistent, actionable prompt shown when an account's token has died (revoked/expired/invalid_grant
 * → sync phase 'auth_error'). Unlike the one-shot toast the SyncManager emits, this stays put until the
 * user reconnects — which is the only thing that fixes it. While auth-blocked, NOTHING syncs for that
 * account (the REST poll and IMAP push both share the dead token), so this is deliberately prominent.
 *
 * Monochrome per DESIGN.md: a --danger dot carries the "needs attention" meaning; the surface stays
 * paper and the action is a text button. Returns null when every account is healthy.
 */
export function ReauthBanner(): JSX.Element | null {
  const accounts = useStore((s) => s.accounts)
  const syncStatuses = useStore((s) => s.syncStatuses)
  const reconnectAccount = useStore((s) => s.reconnectAccount)
  const busy = useStore((s) => s.addingAccount !== null)

  const dead = syncStatuses
    .filter((st) => st.phase === 'auth_error')
    .map((st) => accounts.find((a) => a.id === st.accountId))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))

  if (dead.length === 0) return null

  return (
    <div
      className="reauth-banner"
      role="alert"
      aria-live="assertive"
      style={{
        position: 'fixed',
        top: 52,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1000,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        maxWidth: 460,
        padding: '12px 16px',
        background: 'var(--paper, #fff)',
        border: '1px solid var(--line, #e8e8e8)',
        borderRadius: 10,
        boxShadow: '0 6px 24px rgba(0,0,0,0.12)',
        fontFamily: 'var(--sans)',
        fontSize: 12.5,
        color: 'var(--ink, #111111)'
      }}
    >
      {dead.map((a) => (
        <div
          key={a.id}
          style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 280 }}
        >
          <span
            aria-hidden
            style={{
              flex: 'none',
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: 'var(--danger)'
            }}
          />
          <span style={{ flex: 1 }}>
            <b>{a.email}</b> disconnected — sign in again to resume mail.
          </span>
          <button
            type="button"
            className="btn-reset"
            disabled={busy}
            aria-label={`Reconnect ${a.email}`}
            onClick={() => {
              if (!busy) void reconnectAccount(a.id)
            }}
            style={{
              flex: 'none',
              fontWeight: 600,
              color: busy ? 'var(--gray-2)' : 'var(--ink)',
              cursor: busy ? 'default' : 'pointer'
            }}
          >
            {busy ? 'Reconnecting…' : 'Reconnect'}
          </button>
        </div>
      ))}
    </div>
  )
}
