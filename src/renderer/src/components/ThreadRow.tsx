import { useStore } from '../store'
import { relTime } from './util'
import { SnoozeButton } from './SnoozeMenu'
import { fmtWhen } from './snooze'
import type { Thread, MessageLabel } from '@shared/domain/model'

function aiLabel(thread: Thread): MessageLabel | undefined {
  return thread.labels.find((l) => l.source === 'ai')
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
  const selectedThreadId = useStore((s) => s.selectedThreadId)
  const isChecked = useStore((s) => s.selected.has(thread.id))
  const isSurfaced = useStore((s) => s.surfaced.includes(thread.id))
  const toggleSelect = useStore((s) => s.toggleSelect)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const unsnoozeThread = useStore((s) => s.unsnoozeThread)

  const primary = aiLabel(thread)
  const variant = labelVariant(primary?.name)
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
      {primary ? (
        <div
          className={'label ' + variant}
          style={primary.color ? ({ ['--dot']: primary.color } as React.CSSProperties) : undefined}
        >
          {primary.name}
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
