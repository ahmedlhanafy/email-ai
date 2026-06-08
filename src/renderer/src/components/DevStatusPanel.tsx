import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import { LlmCallsSection } from './DevLlmPanel'
import type { DevProcess } from '@shared/ipc/contract'

/** Human-readable "Ns ago" for the last-update timestamp. */
function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 1) return 'now'
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  return `${h}h ago`
}

/**
 * DEV-ONLY background-process status dropdown, anchored under the title-bar status button. Lists each
 * surfaced async process (sync, embeddings, labeling, AI model, outbox) with a state dot, one-line
 * detail, an optional progress bar, and a cumulative count. Closes on outside-click + Escape (mirrors
 * SnoozeMenu). Reads the latest 'dev:status' snapshot from the store; renders nothing useful in prod
 * (the snapshot stays null because no dev event ever fires).
 */
export function DevStatusPanel({ onClose }: { onClose: () => void }): JSX.Element {
  const devStatus = useStore((s) => s.devStatus)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    // Defer doc listener so the opening click doesn't immediately close it.
    const id = window.setTimeout(() => document.addEventListener('mousedown', onDoc), 0)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])

  const processes = devStatus?.processes ?? []

  return (
    <div ref={ref} className="dev-status-panel" onClick={(e) => e.stopPropagation()}>
      <div className="dev-status-head">Background processes</div>
      {processes.length === 0 ? (
        <div className="dev-status-empty">No activity</div>
      ) : (
        <div className="dev-status-list">
          {processes.map((p) => (
            <DevRow key={p.id} p={p} />
          ))}
        </div>
      )}
      <LlmCallsSection />
    </div>
  )
}

function DevRow({ p }: { p: DevProcess }): JSX.Element {
  const pct = p.progress != null ? Math.round(Math.max(0, Math.min(1, p.progress)) * 100) : null
  return (
    <div className="dev-row">
      <div className="dev-row-top">
        <span className={'dev-status-dot ' + p.state} aria-hidden />
        <span className="dev-row-label">{p.label}</span>
        {p.count != null ? <span className="dev-row-count">{p.count}</span> : null}
        <span className="dev-row-ago">{ago(p.updatedAt)}</span>
      </div>
      <div className="dev-row-detail">{p.detail}</div>
      {pct != null ? (
        <div className="dev-progress" aria-hidden>
          <div className="dev-progress-bar" style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  )
}
