import { useState } from 'react'
import { useStore } from '../store'
import type { LlmCallRecord } from '@shared/ipc/contract'

/** Human-readable "Ns ago" for a call's start timestamp. */
function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 1) return 'now'
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  return `${Math.round(m / 60)}h ago`
}

/** Pretty-print the JSON-stringified request messages; fall back to raw text if it isn't JSON. */
function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

/**
 * One captured LLM call. Collapsed it shows feature / provider·model / age + a metrics line (duration,
 * tokens in/out, cache, finish reason). Expanded it reveals the raw request messages and raw response.
 */
function LlmRow({ c }: { c: LlmCallRecord }): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className={'dev-llm-row' + (c.error ? ' err' : '')}>
      <button
        type="button"
        className="btn-reset dev-llm-row-head"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="dev-llm-model">
          {c.provider} · {c.model}
        </span>
        <span className="dev-llm-ago">{ago(c.startedAt)}</span>
      </button>
      <div className="dev-llm-meta">
        <span>{c.durationMs} ms</span>
        <span>
          in {c.tokensIn ?? '—'} · out {c.tokensOut ?? '—'}
        </span>
        {c.cacheReadTokens != null ? (
          <span>
            cache r{c.cacheReadTokens}/c{c.cacheCreationTokens ?? 0}
          </span>
        ) : null}
        <span>{c.finishReason ?? '—'}</span>
        <span className="dev-llm-method">{c.method}</span>
      </div>
      {c.error ? <div className="dev-llm-error">{c.error}</div> : null}
      {open ? (
        <div className="dev-llm-raw">
          <div className="dev-llm-raw-label">Request</div>
          <pre className="dev-llm-pre">{prettyJson(c.requestMessages)}</pre>
          <div className="dev-llm-raw-label">Response</div>
          <pre className="dev-llm-pre">{c.responseText || '—'}</pre>
        </div>
      ) : null}
    </div>
  )
}

/**
 * DEV-ONLY LLM inspector section, embedded at the bottom of the title-bar Background-processes dev
 * menu (DevStatusPanel). Lists recent LLM calls (newest-first, capped at 50) with tokens, duration,
 * finish reason, cache accounting, and expandable raw request/response. Reads the live 'dev:llmCall'
 * ring buffer from the store. Outside-click / Escape closing is owned by the host panel.
 */
export function LlmCallsSection(): JSX.Element {
  const calls = useStore((s) => s.llmCalls)
  // Collapsed feature groups, keyed by feature name so the state survives re-renders as new calls
  // stream in (groups come and go, but a feature's collapsed state stays pinned to its name).
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const toggle = (feature: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(feature)) next.delete(feature)
      else next.add(feature)
      return next
    })

  // Group by feature ("type"), preserving newest-first order: a feature's first appearance in the
  // already-sorted list fixes both its rank (most-recently-active group on top) and its row order.
  const groups: Array<{ feature: LlmCallRecord['feature']; calls: LlmCallRecord[] }> = []
  const byFeature = new Map<string, LlmCallRecord[]>()
  for (const c of calls) {
    let arr = byFeature.get(c.feature)
    if (!arr) {
      arr = []
      byFeature.set(c.feature, arr)
      groups.push({ feature: c.feature, calls: arr })
    }
    arr.push(c)
  }
  return (
    <div className="dev-llm-section">
      <div className="dev-llm-head">LLM calls</div>
      {calls.length === 0 ? (
        <div className="dev-llm-empty">No calls yet</div>
      ) : (
        <div className="dev-llm-list">
          {groups.map((g) => {
            const isCollapsed = collapsed.has(g.feature)
            return (
              <div className="dev-llm-group" key={g.feature}>
                <button
                  type="button"
                  className="btn-reset dev-llm-group-head"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggle(g.feature)}
                >
                  <span className="dev-llm-caret" aria-hidden>
                    {isCollapsed ? '▸' : '▾'}
                  </span>
                  <span className="dev-llm-group-name">{g.feature}</span>
                  <span className="dev-llm-group-count">{g.calls.length}</span>
                </button>
                {isCollapsed ? null : g.calls.map((c) => <LlmRow key={c.id} c={c} />)}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
