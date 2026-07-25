// src/renderer/src/components/UiBlockRenderer.tsx — renders the streamable UI-DSL union.
// Every interactive control funnels into store.dispatchUiAction; nothing mutates outside the
// existing triage/compose store paths. Reuses the monochrome agent-* / EmailCard look.
import { useRef, useState } from 'react'
import { useStore } from '../store'
import { relTime } from './util'
import type { AgentId } from '@shared/domain/agent-def'
import type { MessageId } from '@shared/domain/ids'
import type { ChecklistItem, SwipeCard, UiAction, UiBlock } from '@shared/domain/ui-dsl'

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

/** Render blocks in order, collecting adjacent email cards into a responsive grid. */
function UiBlockList({ blocks, agentId }: { blocks: UiBlock[]; agentId?: AgentId }): JSX.Element {
  const items: JSX.Element[] = []
  for (let i = 0; i < blocks.length; ) {
    const block = blocks[i]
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
  return <>{items}</>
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

/**
 * A swipeable_cards block: a Tinder-style stack of thread-anchored cards, one on top at a time, with
 * faint cards peeking behind it for depth. Drag the top card (or use the buttons) — acting or skipping
 * flies it off and the next card rises. This is the one-at-a-time inverse of checklist's batch-on-a-
 * group model; each card is an individual act-or-dismiss decision.
 */
const SWIPE_THRESHOLD = 96
function UiSwipeableCards({
  block
}: {
  block: Extract<UiBlock, { type: 'swipeable_cards' }>
}): JSX.Element | null {
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)
  const total = block.cards.length
  // Index of the card on top of the stack; passing the last lands on the all-caught-up state.
  const [index, setIndex] = useState(0)
  // Live horizontal drag offset (px) of the top card, whether a pointer drag is active, and — once
  // released past the threshold — which way the card is flying off before it advances.
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [gone, setGone] = useState<'left' | 'right' | null>(null)
  const startX = useRef(0)

  if (total === 0) return null

  // Past the last card — calm, monochrome "done" state instead of a card.
  if (index >= total) {
    return (
      <div className="ui-swipe">
        {block.title ? (
          <div className="ui-swipe-head">
            <span className="ui-swipe-title">{cleanText(block.title)}</span>
          </div>
        ) : null}
        <div className="ui-swipe-done">All caught up.</div>
      </div>
    )
  }

  const card: SwipeCard = block.cards[index]
  // Default action row when the card supplies none — mirrors EmailCard's Open / Reply / Archive / Snooze.
  const actions: UiAction[] =
    card.actions && card.actions.length > 0
      ? card.actions
      : [
          { kind: 'open', label: 'Open', threadId: card.threadId },
          { kind: 'reply', label: 'Reply', threadId: card.threadId },
          { kind: 'archive', label: 'Archive', threadId: card.threadId },
          { kind: 'snooze', label: 'Snooze', threadId: card.threadId }
        ]

  const advance = (): void => {
    setIndex((i) => i + 1)
    setDx(0)
    setDragging(false)
    setGone(null)
  }
  // Fly the top card off toward `dir`; onTransitionEnd advances once the transform lands.
  const flyOut = (dir: 'left' | 'right'): void => {
    setDragging(false)
    setGone(dir)
  }
  // Acting carries the card's threadId/messageId, then flies the card away and advances.
  const act = (a: UiAction): void => {
    dispatchUiAction({ threadId: card.threadId, messageId: card.messageId, ...a })
    flyOut('right')
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    // Let the action buttons handle their own clicks; only the card body is a drag handle.
    if (gone || (e.target as HTMLElement).closest('button')) return
    startX.current = e.clientX
    setDragging(true)
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    if (dragging) setDx(e.clientX - startX.current)
  }
  const onPointerUp = (): void => {
    if (!dragging) return
    if (Math.abs(dx) > SWIPE_THRESHOLD) flyOut(dx > 0 ? 'right' : 'left')
    else {
      setDragging(false)
      setDx(0)
    }
  }

  // Top-card transform: follow the finger while dragging (with a slight tilt); the gone-* class drives
  // the fly-out; otherwise spring back to rest (the CSS transition eases both spring-back and fly-out).
  const cardStyle: React.CSSProperties = gone
    ? {}
    : dragging
      ? { transform: `translateX(${dx}px) rotate(${dx * 0.05}deg)`, transition: 'none' }
      : { transform: 'translateX(0) rotate(0deg)' }
  // 0–1 progress into a swipe — fades in the "Skip" stamp on the side you're dragging toward.
  const swipeProgress = Math.min(Math.abs(dx) / SWIPE_THRESHOLD, 1)

  return (
    <div className="ui-swipe">
      <div className="ui-swipe-head">
        {block.title ? <span className="ui-swipe-title">{cleanText(block.title)}</span> : null}
        <span className="ui-swipe-progress">
          {index + 1} of {total}
        </span>
      </div>
      <div className="ui-swipe-stack">
        {/* the next cards in the queue, fanned out behind so you can see what's coming (deepest first) */}
        {[2, 1].map((depth) => {
          const c = block.cards[index + depth]
          if (!c) return null
          return (
            <div className={`ui-swipe-card ui-swipe-behind d${depth}`} key={c.id} aria-hidden="true">
              <div className="agent-email-top">
                <span className="agent-email-from">{c.from}</span>
                <span className="agent-email-time">{relTime(c.date)}</span>
              </div>
              <div className="agent-email-subj">{c.subject}</div>
              {c.snippet ? <p className="agent-email-snippet">{cleanText(c.snippet)}</p> : null}
            </div>
          )
        })}
        <div
          className={
            'ui-swipe-card' +
            (dragging ? ' dragging' : '') +
            (gone ? ` gone-${gone}` : '')
          }
          style={cardStyle}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          // Key off opacity (it always transitions, even under reduced-motion where transform is
          // disabled) so the card reliably advances once it has flown off.
          onTransitionEnd={(e) => {
            if (gone && e.propertyName === 'opacity') advance()
          }}
        >
          <span
            className={'ui-swipe-stamp' + (dx < 0 ? ' left' : ' right')}
            style={{ opacity: dragging ? swipeProgress : 0 }}
          >
            Skip
          </span>
          <div className="agent-email-top">
            <span className="agent-email-from">{card.from}</span>
            <span className="agent-email-time">{relTime(card.date)}</span>
          </div>
          <div className="agent-email-subj">{card.subject}</div>
          {card.snippet ? <p className="agent-email-snippet">{cleanText(card.snippet)}</p> : null}
          <div className="agent-email-actions ui-swipe-actions">
            {actions.map((a, i) => (
              <button
                key={i}
                type="button"
                className={'btn-reset agent-email-btn' + (i === 0 ? ' primary' : '')}
                onClick={() => act(a)}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="ui-swipe-foot">
        <span className="ui-swipe-hint">Drag a card aside, or</span>
        <button type="button" className="btn-reset ui-swipe-skip" onClick={() => flyOut('left')}>
          Skip
        </button>
      </div>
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
            <UiBlockList blocks={block.children} agentId={agentId} />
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
    case 'swipeable_cards':
      return <UiSwipeableCards block={block} />
    default:
      return null
  }
}
