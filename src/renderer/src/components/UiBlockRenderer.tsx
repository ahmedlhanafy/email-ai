// src/renderer/src/components/UiBlockRenderer.tsx — renders the streamable UI-DSL union.
// Every interactive control funnels into store.dispatchUiAction; nothing mutates outside the
// existing triage/compose store paths. Reuses the monochrome agent-* / EmailCard look.
import { useState } from 'react'
import { useStore } from '../store'
import { relTime } from './util'
import type { AgentId } from '@shared/domain/agent-def'
import type { MessageId } from '@shared/domain/ids'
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

/**
 * Render related blocks as one composed surface. Adjacent email cards share a responsive grid and
 * adjacent stats share a single summary panel instead of landing as unrelated timeline rows.
 */
export function UiBlockStack({
  blocks,
  agentId
}: {
  blocks: UiBlock[]
  agentId?: AgentId
}): JSX.Element {
  const items: JSX.Element[] = []
  for (let i = 0; i < blocks.length; ) {
    const block = blocks[i]

    if (block.type === 'stat') {
      const stats: Extract<UiBlock, { type: 'stat' }>[] = [block]
      let j = i + 1
      while (j < blocks.length && blocks[j].type === 'stat') {
        stats.push(blocks[j] as Extract<UiBlock, { type: 'stat' }>)
        j++
      }
      items.push(
        <div className="ui-stat-group" key={i}>
          {stats.map((stat, statIndex) => (
            <div className="ui-stat" key={`${stat.label}-${statIndex}`}>
              <span className="ui-stat-label">{cleanText(stat.label)}</span>
              <span className="ui-stat-value">{cleanText(stat.value)}</span>
            </div>
          ))}
        </div>
      )
      i = j
      continue
    }

    if (block.type !== 'email_card') {
      items.push(<UiBlockRenderer block={block} agentId={agentId} key={i} />)
      i++
      continue
    }

    const cards: Extract<UiBlock, { type: 'email_card' }>[] = [block]
    let j = i + 1
    while (j < blocks.length && blocks[j].type === 'email_card') {
      cards.push(blocks[j] as Extract<UiBlock, { type: 'email_card' }>)
      j++
    }
    items.push(
      <div className="agent-card-grid" key={i}>
        {cards.map((card, cardIndex) => (
          <UiEmailCard block={card} key={`${card.threadId}-${card.messageId ?? cardIndex}`} />
        ))}
      </div>
    )
    i = j
  }
  return <div className="ui-block-stack">{items}</div>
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
  const resolvedAction = { ...action, ...override }
  return (
    <button
      type="button"
      className={`btn-reset agent-email-btn ui-action-${action.kind}${primary ? ' primary' : ''}`}
      onClick={() => dispatchUiAction(resolvedAction)}
    >
      {action.label}
    </button>
  )
}

/** An email_card block: the same look & actions as the Companion's EmailCard, wired to the DSL. */
function UiEmailCard({ block }: { block: Extract<UiBlock, { type: 'email_card' }> }): JSX.Element {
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
          <ActionButton
            key={i}
            action={a}
            primary={i === 0}
            // Ensure the card's threadId/messageId carry even when the action omits them.
            override={{ threadId: block.threadId, messageId: block.messageId, ...a }}
          />
        ))}
      </div>
    </div>
  )
}

/** A dense, non-selectable result list for scanning several grounded emails. */
function UiEmailList({ block }: { block: Extract<UiBlock, { type: 'email_list' }> }): JSX.Element {
  return (
    <div className="ui-email-list">
      {block.title ? (
        <div className="ui-email-list-head">
          <div className="ui-email-list-title">{cleanText(block.title)}</div>
          <span className="ui-email-list-count">{block.items.length} emails</span>
        </div>
      ) : null}
      <div className="ui-email-list-rows">
        {block.items.map((item, itemIndex) => {
          const actions: UiAction[] =
            item.actions && item.actions.length > 0
              ? item.actions
              : [{ kind: 'open', label: 'Open', threadId: item.threadId, messageId: item.messageId }]
          return (
            <article
              className="ui-email-list-row"
              key={`${item.threadId}-${item.messageId ?? itemIndex}`}
            >
              <div className="ui-email-list-copy">
                <div className="ui-email-list-top">
                  <span className="ui-email-list-from">{cleanText(item.from)}</span>
                  <span className="ui-email-list-time">{relTime(item.date)}</span>
                </div>
                <div className="ui-email-list-subject">{cleanText(item.subject)}</div>
                {item.snippet ? (
                  <p className="ui-email-list-snippet">{cleanText(item.snippet)}</p>
                ) : null}
              </div>
              <div className="ui-email-list-tail">
                {item.badge ? (
                  <span className="ui-email-list-badge">{cleanText(item.badge)}</span>
                ) : null}
                <div className="ui-email-list-actions">
                  {actions.map((action, actionIndex) => (
                    <ActionButton
                      action={action}
                      override={{
                        threadId: item.threadId,
                        messageId: item.messageId,
                        ...action
                      }}
                      key={actionIndex}
                    />
                  ))}
                </div>
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}

/** A checklist block: multi-select rows + a bulk action row applied to each selected item. */
function UiChecklist({ block }: { block: Extract<UiBlock, { type: 'checklist' }> }): JSX.Element {
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)
  const unsubscribeMessages = useStore((s) => s.unsubscribeMessages)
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
    const items = selectedItems()
    // Unsubscribe runs as ONE batch (single IPC + one summary toast) rather than per-row dispatch.
    if (action.kind === 'unsubscribe') {
      const ids = items.map((it) => it.messageId).filter((id): id is MessageId => Boolean(id))
      if (ids.length) void unsubscribeMessages(ids)
      return
    }
    for (const it of items) {
      if (!it.threadId) continue
      dispatchUiAction({ ...action, threadId: it.threadId, messageId: it.messageId })
    }
  }

  // Only rows with a threadId are selectable (static rows have a disabled checkbox).
  const selectable = block.items.filter((it) => it.threadId)
  const selectedCount = selectable.filter((it) => selected[it.id]).length
  const allSelected = selectable.length > 0 && selectedCount === selectable.length
  const anySelected = selectedCount > 0

  const setAll = (value: boolean): void =>
    setSelected(() => {
      const next: Record<string, boolean> = {}
      for (const it of selectable) next[it.id] = value
      return next
    })

  return (
    <div className="ui-checklist">
      {block.title || selectable.length > 0 ? (
        <div className="ui-checklist-head">
          {block.title ? (
            <div className="ui-checklist-title">{cleanText(block.title)}</div>
          ) : (
            <span />
          )}
          {selectable.length > 0 ? (
            <button
              type="button"
              className="btn-reset ui-checklist-selectall"
              aria-pressed={allSelected}
              onClick={() => setAll(!allSelected)}
            >
              {allSelected ? 'Unselect all' : 'Select all'}
              <span className="ui-checklist-count">
                {selectedCount}/{selectable.length}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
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
              className={`btn-reset agent-email-btn ui-action-${a.kind}${i === 0 ? ' primary' : ''}`}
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
            <UiBlockStack blocks={block.children} agentId={agentId} />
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
    case 'email_list':
      return <UiEmailList block={block} />
    case 'checklist':
      return <UiChecklist block={block} />
    default:
      return null
  }
}
