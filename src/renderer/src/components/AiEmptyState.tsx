import type { ReactNode } from 'react'

/**
 * Shared "Connect a model" empty state — a centered card with a circular mark, a serif title,
 * a serif body, and a primary button. Used by both the Companion (agent unavailable) and Focus
 * mode (Brief needs a cloud model). Markup mirrors the old Companion .agent-empty block but uses
 * neutral, pane-agnostic class names scoped under .ai-empty so it centers in a full-width pane too.
 */
export function AiEmptyState(props: {
  title: string
  body: ReactNode
  ctaLabel: string
  onCta: () => void
}): JSX.Element {
  return (
    <div className="ai-empty">
      <div className="ai-empty-mark" />
      <h3 className="ai-empty-title">{props.title}</h3>
      <p className="ai-empty-body">{props.body}</p>
      <button type="button" className="btn-reset ai-empty-btn" onClick={props.onCta}>
        {props.ctaLabel}
      </button>
    </div>
  )
}
