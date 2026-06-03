import { useStore, visibleThreads } from '../store'
import { relTime } from './util'
import { SnoozeButton } from './SnoozeMenu'
import { fmtWhen } from './snooze'
import { WELL_KNOWN_FOLDERS } from '@shared/domain/model'
import type { Thread, MessageLabel, WellKnownFolder, Draft } from '@shared/domain/model'

const FOLDER_TITLES: Record<WellKnownFolder, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  archive: 'Archive',
  trash: 'Trash',
  spam: 'Spam'
}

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

export function InboxPane(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const threads = useStore((s) => s.threads)
  const activeFolder = useStore((s) => s.activeFolder)
  const snoozedView = useStore((s) => s.snoozedView)
  const activeLabel = useStore((s) => s.activeLabel)
  const selectedThreadId = useStore((s) => s.selectedThreadId)
  const selected = useStore((s) => s.selected)
  const surfaced = useStore((s) => s.surfaced)
  const inboxWidth = useStore((s) => s.inboxWidth)
  const drafts = useStore((s) => s.drafts)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const selectRow = useStore((s) => s.selectRow)
  const toggleSelect = useStore((s) => s.toggleSelect)
  const selectAll = useStore((s) => s.selectAll)
  const openCompose = useStore((s) => s.openCompose)
  const openDraft = useStore((s) => s.openDraft)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const unsnoozeThread = useStore((s) => s.unsnoozeThread)

  const firstName = (accounts[0]?.displayName ?? 'there').trim().split(/\s+/)[0]
  const folderTitle = snoozedView ? 'Snoozed' : activeFolder ? FOLDER_TITLES[activeFolder] : 'All mail'
  const isDrafts = !snoozedView && activeFolder === 'drafts'

  const visible = visibleThreads({ threads, activeLabel })
  const allSelected = visible.length > 0 && visible.every((t) => selected.has(t.id))

  const onRowClick = (e: React.MouseEvent, id: Thread['id']): void => {
    if (e.shiftKey) selectRow(id, 'range')
    else if (e.metaKey || e.ctrlKey) selectRow(id, 'toggle')
    else selectRow(id, 'open')
  }

  const attention = threads.filter((t) =>
    t.labels.some((l) => l.name === 'Action needed' || l.name === 'Awaiting reply')
  ).length

  const tabs: Array<{ label: string; value: string | null }> = [
    { label: 'All', value: null },
    { label: 'Action needed', value: 'Action needed' },
    { label: 'Awaiting reply', value: 'Awaiting reply' },
    { label: 'Receipts', value: 'Receipt' },
    { label: 'FYI', value: 'FYI' }
  ]

  return (
    <section className="inbox" style={{ flex: `0 0 ${inboxWidth}px`, width: inboxWidth }}>
      <div className="inbox-head">
        <div className="ih-top">
          <div className="crumb">{folderTitle}</div>
          <button type="button" className="compose-btn" onClick={() => openCompose('new')}>
            ✎ Compose
          </button>
        </div>
        <h1>Good morning, {firstName}.</h1>
        <div className="sub">
          {isDrafts ? (
            <b>
              {drafts.length} draft{drafts.length === 1 ? '' : 's'}
            </b>
          ) : snoozedView ? (
            <b>
              {threads.length} snoozed conversation{threads.length === 1 ? '' : 's'}
            </b>
          ) : (
            <>
              <b>
                {threads.length} message{threads.length === 1 ? '' : 's'}
              </b>{' '}
              · {attention} want your attention
            </>
          )}
        </div>
      </div>

      {isDrafts ? (
        <div className="list">
          {drafts.length === 0 ? (
            <div className="inbox-empty">No drafts yet.</div>
          ) : (
            drafts.map((d) => <DraftRow key={d.id} draft={d} onOpen={() => void openDraft(d.id)} />)
          )}
        </div>
      ) : (
        <>
          <nav className="filterbar">
            {tabs.map((t) => (
              <a
                key={t.label}
                className={activeLabel === t.value ? 'active' : ''}
                onClick={() => setActiveLabel(t.value)}
              >
                {t.label}
              </a>
            ))}
            <div className="spacer"></div>
            <a
              className="selectall"
              onClick={() => (allSelected ? useStore.getState().clearSelection() : selectAll(visible.map((t) => t.id)))}
            >
              {allSelected ? 'Clear' : 'Select all'}
            </a>
            <span className="count">{activeLabel ? `Showing ${visible.length}` : 'Showing all'}</span>
          </nav>

          {selected.size > 0 ? <BulkBar count={selected.size} /> : null}

          <div className="list">
            {visible.map((thread) => {
              const primary = aiLabel(thread)
              const variant = labelVariant(primary?.name)
              const sender =
                thread.participants[0]?.name || thread.participants[0]?.email || 'Unknown'
              const isSurfaced = surfaced.includes(thread.id)
              const isChecked = selected.has(thread.id)
              const classes =
                'mail' +
                (thread.unreadCount > 0 ? ' unread' : '') +
                (isSurfaced ? ' surfaced' : '') +
                (isChecked ? ' selected' : '') +
                (selectedThreadId === thread.id ? ' opened' : '')
              return (
                <article
                  key={thread.id}
                  className={classes}
                  onClick={(e) => onRowClick(e, thread.id)}
                >
                  <input
                    type="checkbox"
                    className="mail-check"
                    checked={isChecked}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSelect(thread.id)}
                    aria-label="Select conversation"
                  />
                  {primary ? <div className={'label ' + variant}>{primary.name}</div> : null}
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
            })}
          </div>
        </>
      )}
    </section>
  )
}

/** Floating action bar shown when >0 threads are checked. Calls the BULK channels then clears. */
function BulkBar({ count }: { count: number }): JSX.Element {
  const bulkArchive = useStore((s) => s.bulkArchive)
  const bulkTrash = useStore((s) => s.bulkTrash)
  const bulkMarkRead = useStore((s) => s.bulkMarkRead)
  const bulkMove = useStore((s) => s.bulkMove)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const clearSelection = useStore((s) => s.clearSelection)
  // Move/Label targets: every well-known folder except drafts (not a move target).
  const moveTargets = WELL_KNOWN_FOLDERS.filter((f) => f !== 'drafts')

  // No bulk-snooze IPC: fan out per-thread (each emits a changeset; the list reconciles).
  const bulkSnooze = (untilMs: number): void => {
    const ids = [...useStore.getState().selected]
    clearSelection()
    for (const id of ids) void snoozeThread(id, untilMs)
  }

  return (
    <div className="bulkbar">
      <span className="bb-count">{count} selected</span>
      <div className="bb-actions">
        <button type="button" onClick={() => void bulkArchive()}>
          Archive
        </button>
        <button type="button" onClick={() => void bulkTrash()}>
          Trash
        </button>
        <button type="button" onClick={() => void bulkMarkRead(true)}>
          Mark read
        </button>
        <SnoozeButton as="button" label="Snooze" align="left" onPick={(untilMs) => void bulkSnooze(untilMs)} />
        <select
          className="bb-move"
          defaultValue=""
          onChange={(e) => {
            const f = e.target.value as WellKnownFolder | ''
            if (f) void bulkMove(f)
            e.currentTarget.value = ''
          }}
        >
          <option value="">Move…</option>
          {moveTargets.map((f) => (
            <option key={f} value={f}>
              {FOLDER_TITLES[f]}
            </option>
          ))}
        </select>
      </div>
      <span className="bb-clear" onClick={() => clearSelection()}>
        Cancel
      </span>
    </div>
  )
}

function DraftRow({ draft, onOpen }: { draft: Draft; onOpen: () => void }): JSX.Element {
  const recipients = draft.to.map((a) => a.name || a.email).join(', ')
  return (
    <article className="mail" onClick={onOpen}>
      <div className="row">
        <span className="sender">{recipients || 'Draft'}</span>
        <span className="subject">{draft.subject || '(no subject)'}</span>
        <span className="time">{relTime(draft.updatedAt)}</span>
      </div>
      <div className="snippet">{draft.bodyText.trim() || 'No content'}</div>
    </article>
  )
}
