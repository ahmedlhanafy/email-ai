import { useEffect } from 'react'
import { useStore } from '../store'
import type { Toast } from '../store'

/** Auto-dismiss windows: undoable toasts linger long enough to act on; the rest fade fast. */
const DISMISS_MS = 5000
const UNDO_DISMISS_MS = 11000

export function ToastStack(): JSX.Element | null {
  const toasts = useStore((s) => s.toasts)
  if (toasts.length === 0) return null
  return (
    <div className="toast-stack">
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
    </div>
  )
}

function ToastItem({ toast }: { toast: Toast }): JSX.Element {
  const dismissToast = useStore((s) => s.dismissToast)
  const undoToast = useStore((s) => s.undoToast)

  const undoable = !!toast.undoToken || !!toast.onUndo

  useEffect(() => {
    const ttl = undoable ? UNDO_DISMISS_MS : DISMISS_MS
    const h = setTimeout(() => dismissToast(toast.id), ttl)
    return () => clearTimeout(h)
  }, [toast.id, undoable, dismissToast])

  // Errors are interruption-worthy (use role=alert / assertive); success/info politely announce.
  const assertive = toast.level === 'error'
  return (
    <div
      className={'toast toast-' + toast.level}
      role={assertive ? 'alert' : 'status'}
      aria-live={assertive ? 'assertive' : 'polite'}
    >
      <span className="toast-msg">{toast.message}</span>
      {undoable ? (
        <button
          type="button"
          className="toast-undo"
          aria-label={`Undo: ${toast.message}`}
          onClick={() => {
            // Server-token undo (mail:undo) takes precedence; otherwise run the client-side restore.
            if (toast.undoToken) void undoToast(toast.id, toast.undoToken)
            else {
              dismissToast(toast.id)
              void toast.onUndo?.()
            }
          }}
        >
          Undo
        </button>
      ) : null}
      <button
        type="button"
        className="toast-x"
        aria-label="Dismiss notification"
        onClick={() => dismissToast(toast.id)}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  )
}
