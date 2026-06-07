import { useStore } from '../store'
import { invoke } from '../ipc/client'
import { relTime } from './util'
import { SnoozeButton } from './SnoozeMenu'
import { fmtWhen, SNOOZE_PRESETS } from './snooze'
import type { Thread, MessageLabel, WellKnownFolder } from '@shared/domain/model'

/**
 * The AI labels to badge a row with: every distinct AI-sourced label on the thread (a thread can
 * carry several, one per message), de-duped by name and narrowed to the user's `listLabels`
 * allowlist (`null` = show all). Order follows first appearance on the thread.
 */
function aiLabels(thread: Thread, allow: string[] | null): MessageLabel[] {
  const seen = new Set<string>()
  const out: MessageLabel[] = []
  for (const l of thread.labels) {
    if (l.source !== 'ai' || seen.has(l.name)) continue
    if (allow !== null && !allow.includes(l.name)) continue
    seen.add(l.name)
    out.push(l)
  }
  return out
}

/** Max label badges shown inline on a row before the rest collapse into a "+N" chip. */
const MAX_ROW_LABELS = 2

/**
 * Run the action key returned by the native row context menu (see 'menu:threadContext') against the
 * store. `snooze:<key>` resolves to a wake time via SNOOZE_PRESETS at this instant (local time);
 * `move:<folder>` carries the destination. Unknown keys are ignored.
 */
function dispatchThreadMenuAction(id: Thread['id'], action: string): void {
  const s = useStore.getState()
  if (action.startsWith('snooze:')) {
    const preset = SNOOZE_PRESETS.find((p) => p.key === action.slice('snooze:'.length))
    const at = preset?.at(new Date())
    if (at != null) void s.snoozeThread(id, at)
    return
  }
  if (action.startsWith('move:')) {
    void s.moveThread(id, action.slice('move:'.length) as WellKnownFolder)
    return
  }
  switch (action) {
    case 'open':
      s.selectRow(id, 'open')
      return
    case 'markRead':
      void s.markThreadRead(id, true)
      return
    case 'markUnread':
      void s.markThreadRead(id, false)
      return
    case 'archive':
      void s.archiveThread(id)
      return
    case 'delete':
      void s.deleteThread(id)
      return
    case 'spam':
      void s.markSpam(id)
      return
    case 'notSpam':
      void s.notSpam(id)
      return
    case 'unsnooze':
      void s.unsnoozeThread(id)
      return
  }
}

function labelVariant(name: string | undefined): string {
  switch (name) {
    case 'Action needed':
      return 'action'
    case 'Awaiting reply':
      return 'awaiting'
    case 'Meeting':
      return 'meeting'
    default:
      return ''
  }
}

/**
 * A single inbox conversation row. Extracted from InboxPane so the (virtualized) inbox list and any
 * other list can share one row component. The row reads multi-select/surfaced/open state from the
 * store and wires the checkbox + snooze affordances. `onClick` carries the modifier semantics.
 */
export function ThreadRow({
  thread,
  onClick
}: {
  thread: Thread
  onClick: (e: React.MouseEvent) => void
}): JSX.Element {
  const snoozedView = useStore((s) => s.snoozedView)
  const activeFolder = useStore((s) => s.activeFolder)
  const selectedThreadId = useStore((s) => s.selectedThreadId)
  const isChecked = useStore((s) => s.selected.has(thread.id))
  const isSurfaced = useStore((s) => s.surfaced.includes(thread.id))
  const toggleSelect = useStore((s) => s.toggleSelect)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const unsnoozeThread = useStore((s) => s.unsnoozeThread)
  const listLabels = useStore((s) => s.settings?.listLabels ?? null)

  // Native right-click menu: ask main to pop an OS menu (state flags drive the toggle labels), then
  // map the chosen action key back onto the store actions. Snooze keys are resolved to a wake time
  // here so "Tomorrow 9am" is computed at click moment, in local time.
  const onContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    void invoke('menu:threadContext', {
      isRead: thread.unreadCount === 0,
      snoozed: snoozedView,
      inSpam: activeFolder === 'spam'
    }).then((res) => {
      if (res.action) dispatchThreadMenuAction(thread.id, res.action)
    })
  }

  const labels = aiLabels(thread, listLabels)
  const shown = labels.slice(0, MAX_ROW_LABELS)
  const overflow = labels.slice(MAX_ROW_LABELS)
  const sender = thread.participants[0]?.name || thread.participants[0]?.email || 'Unknown'
  const classes =
    'mail' +
    (thread.unreadCount > 0 ? ' unread' : '') +
    (isSurfaced ? ' surfaced' : '') +
    (isChecked ? ' selected' : '') +
    (selectedThreadId === thread.id ? ' opened' : '')

  const isOpen = selectedThreadId === thread.id
  return (
    <article
      className={classes}
      onClick={onClick}
      onContextMenu={onContextMenu}
      role="option"
      aria-selected={isOpen}
      aria-label={`${sender}: ${thread.subject || '(no subject)'}${thread.unreadCount > 0 ? ', unread' : ''}`}
    >
      <input
        type="checkbox"
        className="mail-check"
        checked={isChecked}
        onClick={(e) => e.stopPropagation()}
        onChange={() => toggleSelect(thread.id)}
        aria-label="Select conversation"
      />
      {labels.length > 0 ? (
        <div className="labels">
          {shown.map((l) => (
            <div
              key={l.name}
              className={'label ' + labelVariant(l.name)}
              style={l.color ? ({ ['--dot']: l.color } as React.CSSProperties) : undefined}
            >
              {l.name}
            </div>
          ))}
          {overflow.length > 0 ? (
            <div className="label label-more" title={overflow.map((l) => l.name).join(', ')}>
              +{overflow.length}
            </div>
          ) : null}
        </div>
      ) : null}
      <span className="cite-tag">↗ cited in chat</span>
      <div className="mail-actions" onClick={(e) => e.stopPropagation()}>
        {snoozedView ? (
          <button
            type="button"
            className="row-act"
            title="Unsnooze"
            onClick={() => void unsnoozeThread(thread.id)}
          >
            Unsnooze
          </button>
        ) : (
          <SnoozeButton
            as="button"
            className="row-act"
            label="Snooze"
            align="right"
            onPick={(untilMs) => void snoozeThread(thread.id, untilMs)}
          />
        )}
      </div>
      <div className="row">
        <span className="sender">{sender}</span>
        <span className="subject">{thread.subject || '(no subject)'}</span>
        <span className="time">
          {snoozedView && thread.snoozeUntil != null
            ? `wakes ${fmtWhen(thread.snoozeUntil)}`
            : relTime(thread.lastDate)}
        </span>
      </div>
      <div className="snippet">{thread.snippet}</div>
    </article>
  )
}
