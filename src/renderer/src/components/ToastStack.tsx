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

  useEffect(() => {
    const ttl = toast.undoToken ? UNDO_DISMISS_MS : DISMISS_MS
    const h = setTimeout(() => dismissToast(toast.id), ttl)
    return () => clearTimeout(h)
  }, [toast.id, toast.undoToken, dismissToast])

  return (
    <div className={'toast toast-' + toast.level} role="status">
      <span className="toast-msg">{toast.message}</span>
      {toast.undoToken ? (
        <button
          type="button"
          className="toast-undo"
          onClick={() => void undoToast(toast.id, toast.undoToken as string)}
        >
          Undo
        </button>
      ) : null}
      <button
        type="button"
        className="toast-x"
        aria-label="Dismiss"
        onClick={() => dismissToast(toast.id)}
      >
        ×
      </button>
    </div>
  )
}
