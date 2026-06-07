// src/renderer/src/components/UiBlockRenderer.tsx — renders the streamable UI-DSL union.
// Every interactive control funnels into store.dispatchUiAction; nothing mutates outside the
// existing triage/compose store paths. Reuses the monochrome agent-* / EmailCard look.
import { useState } from 'react'
import { useStore } from '../store'
import { relTime } from './util'
import type { AgentId } from '@shared/domain/agent-def'
import type { ChecklistItem, UiAction, UiBlock } from '@shared/domain/ui-dsl'

/**
 * Strip leaked thread/message ids (26-char ULIDs) and markdown noise from agent-authored prose so
 * the surface always reads cleanly — same belt-and-suspenders as CompanionPane's cleanAgentText.
 */
function cleanText(s: string): string {
  return s
    .replace(/\[\s*`?[0-9][0-9A-Z]{25}`?\s*\]/g, '')
    .replace(/`+\s*[0-9][0-9A-Z]{25}\s*`+/g, '')
    .replace(/\b[0-9][0-9A-Z]{25}\b/g, '')
    .replace(/`+/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^[ \t]*[-*]\s+/gm, '• ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:])/g, '$1')
    .replace(/\(\s*\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A single dispatchable action button (used by button_row and email_card action rows). */
function ActionButton({
  action,
  primary,
  override
}: {
  action: UiAction
  primary?: boolean
  /** Per-item overrides (e.g. checklist rows supply their own threadId). */
  override?: Partial<UiAction>
}): JSX.Element {
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)
  return (
    <button
      type="button"
      className={'btn-reset agent-email-btn' + (primary ? ' primary' : '')}
      onClick={() => dispatchUiAction({ ...action, ...override })}
    >
      {action.label}
    </button>
  )
}

/** An email_card block: the same look & actions as the Companion's EmailCard, wired to the DSL. */
function UiEmailCard({ block }: { block: Extract<UiBlock, { type: 'email_card' }> }): JSX.Element {
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)
  // Default action row when the block supplies none — mirrors EmailCard's Open / Reply / Archive / Snooze.
  const actions: UiAction[] =
    block.actions && block.actions.length > 0
      ? block.actions
      : [
          { kind: 'open', label: 'Open', threadId: block.threadId },
          { kind: 'reply', label: 'Reply', threadId: block.threadId },
          { kind: 'archive', label: 'Archive', threadId: block.threadId },
          { kind: 'snooze', label: 'Snooze', threadId: block.threadId }
        ]
  return (
    <div className="agent-email">
      <div className="agent-email-top">
        <span className="agent-email-from">{block.from}</span>
        <span className="agent-email-time">{relTime(block.date)}</span>
      </div>
      <div className="agent-email-subj">{block.subject}</div>
      {block.snippet ? <p className="agent-email-snippet">{cleanText(block.snippet)}</p> : null}
      <div className="agent-email-actions">
        {actions.map((a, i) => (
          <button
            key={i}
            type="button"
            className="btn-reset agent-email-btn"
            // Ensure the card's threadId/messageId carry even when the action omits them.
            onClick={() =>
              dispatchUiAction({
                threadId: block.threadId,
                messageId: block.messageId,
                ...a
              })
            }
          >
            {a.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** A checklist block: multi-select rows + a bulk action row applied to each selected item. */
function UiChecklist({ block }: { block: Extract<UiBlock, { type: 'checklist' }> }): JSX.Element {
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)
  // Transient selection — keyed by item id, seeded from defaultSelected. Resets per render/run.
  const [selected, setSelected] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {}
    for (const it of block.items) if (it.defaultSelected) init[it.id] = true
    return init
  })

  const toggle = (id: string): void =>
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }))

  const selectedItems = (): ChecklistItem[] => block.items.filter((it) => selected[it.id])

  const runBulk = (action: UiAction): void => {
    for (const it of selectedItems()) {
      if (!it.threadId) continue
      dispatchUiAction({ ...action, threadId: it.threadId, messageId: it.messageId })
    }
  }

  const anySelected = block.items.some((it) => selected[it.id])

  return (
    <div className="ui-checklist">
      {block.title ? <div className="ui-checklist-title">{cleanText(block.title)}</div> : null}
      <div className="ui-checklist-rows">
        {block.items.map((it) => (
          <label
            className={'ui-checklist-row' + (it.threadId ? '' : ' ui-checklist-row-static')}
            key={it.id}
          >
            <input
              type="checkbox"
              className="ui-checklist-box"
              checked={Boolean(selected[it.id])}
              disabled={!it.threadId}
              onChange={() => toggle(it.id)}
            />
            <span className="ui-checklist-text">
              <span className="ui-checklist-primary">{cleanText(it.primary)}</span>
              {it.secondary ? (
                <span className="ui-checklist-secondary">{cleanText(it.secondary)}</span>
              ) : null}
            </span>
            {it.meta ? <span className="ui-checklist-meta">{cleanText(it.meta)}</span> : null}
          </label>
        ))}
      </div>
      {block.bulkActions.length > 0 ? (
        <div className="ui-button-row ui-checklist-bulk">
          {block.bulkActions.map((a, i) => (
            <button
              key={i}
              type="button"
              className={'btn-reset agent-email-btn' + (i === 0 ? ' primary' : '')}
              disabled={!anySelected}
              onClick={() => runBulk(a)}
            >
              {a.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Render one UI-DSL block (recursive for sections). */
export function UiBlockRenderer({
  block,
  agentId
}: {
  block: UiBlock
  agentId?: AgentId
}): JSX.Element | null {
  switch (block.type) {
    case 'markdown':
      return block.text.trim() ? (
        <p className="agent-narration ui-markdown">{cleanText(block.text)}</p>
      ) : null
    case 'stat':
      return (
        <div className="ui-stat">
          <span className="ui-stat-label">{cleanText(block.label)}</span>
          <span className="ui-stat-value">{cleanText(block.value)}</span>
        </div>
      )
    case 'section':
      return (
        <div className="ui-section">
          <div className="ui-section-title">{cleanText(block.title)}</div>
          <div className="ui-section-body">
            {block.children.map((child, i) => (
              <UiBlockRenderer block={child} agentId={agentId} key={i} />
            ))}
          </div>
        </div>
      )
    case 'button_row':
      return (
        <div className="ui-button-row">
          {block.actions.map((a, i) => (
            <ActionButton action={a} primary={i === 0} key={i} />
          ))}
        </div>
      )
    case 'email_card':
      return <UiEmailCard block={block} />
    case 'checklist':
      return <UiChecklist block={block} />
    default:
      return null
  }
}
