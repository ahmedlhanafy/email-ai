import { useEffect, useRef } from 'react'
import { useStore, visibleThreads } from '../store'
import { relTime } from './util'
import { SnoozeButton } from './SnoozeMenu'
import { ThreadRow } from './ThreadRow'
import { useVirtualList } from '../hooks/useVirtualList'
import { WELL_KNOWN_FOLDERS } from '@shared/domain/model'
import type { Thread, WellKnownFolder, Draft } from '@shared/domain/model'

const FOLDER_TITLES: Record<WellKnownFolder, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  archive: 'Archive',
  trash: 'Trash',
  spam: 'Spam'
}

/** Fixed virtualized-row height (must match the .mail clamp height in styles.css). */
export const ROW_HEIGHT = 104
/** Fetch the next page when within this many pixels of the list bottom. */
const SCROLL_THRESHOLD = 600

export function InboxPane(): JSX.Element {
  const accounts = useStore((s) => s.accounts)
  const threads = useStore((s) => s.threads)
  const activeFolder = useStore((s) => s.activeFolder)
  const snoozedView = useStore((s) => s.snoozedView)
  const activeLabel = useStore((s) => s.activeLabel)
  const selected = useStore((s) => s.selected)
  const inboxWidth = useStore((s) => s.inboxWidth)
  const drafts = useStore((s) => s.drafts)
  const threadsHasMore = useStore((s) => s.threadsHasMore)
  const threadsLoadingMore = useStore((s) => s.threadsLoadingMore)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const selectRow = useStore((s) => s.selectRow)
  const selectAll = useStore((s) => s.selectAll)
  const openCompose = useStore((s) => s.openCompose)
  const openDraft = useStore((s) => s.openDraft)
  const loadMoreThreads = useStore((s) => s.loadMoreThreads)

  const firstName = (accounts[0]?.displayName ?? 'there').trim().split(/\s+/)[0]
  const folderTitle = snoozedView ? 'Snoozed' : activeFolder ? FOLDER_TITLES[activeFolder] : 'All mail'
  const isDrafts = !snoozedView && activeFolder === 'drafts'

  const visible = visibleThreads({ threads, activeLabel })
  const allSelected = visible.length > 0 && visible.every((t) => selected.has(t.id))

  // Virtualized window over the visible threads. `activeLabel` filtering happens before the window,
  // so infinite-scroll only kicks in when the *unfiltered* listing has more pages (a filtered tab is
  // a client-side narrowing of already-loaded threads).
  const vlist = useVirtualList(visible.length, ROW_HEIGHT)

  // When the active (j/k) row moves, scroll it into view under virtualization.
  const selectedThreadId = useStore((s) => s.selectedThreadId)
  useEffect(() => {
    if (!selectedThreadId) return
    const idx = visible.findIndex((t) => t.id === selectedThreadId)
    if (idx >= 0) vlist.scrollToIndex(idx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedThreadId])

  const onRowClick = (e: React.MouseEvent, id: Thread['id']): void => {
    if (e.shiftKey) selectRow(id, 'range')
    else if (e.metaKey || e.ctrlKey) selectRow(id, 'toggle')
    else selectRow(id, 'open')
  }

  // Infinite scroll: fetch the next folder page as the user nears the bottom.
  const onScroll = (): void => {
    const el = vlist.containerRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < SCROLL_THRESHOLD) {
      void loadMoreThreads()
    }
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
          <nav className="filterbar" aria-label="Filter conversations">
            {tabs.map((t) => (
              <button
                key={t.label}
                type="button"
                className={'btn-reset' + (activeLabel === t.value ? ' active' : '')}
                aria-pressed={activeLabel === t.value}
                onClick={() => setActiveLabel(t.value)}
              >
                {t.label}
              </button>
            ))}
            <div className="spacer"></div>
            <button
              type="button"
              className="btn-reset selectall"
              onClick={() => (allSelected ? useStore.getState().clearSelection() : selectAll(visible.map((t) => t.id)))}
            >
              {allSelected ? 'Clear' : 'Select all'}
            </button>
            <span className="count">{activeLabel ? `Showing ${visible.length}` : 'Showing all'}</span>
          </nav>

          {selected.size > 0 ? <BulkBar count={selected.size} /> : null}

          <div
            className="list"
            ref={vlist.containerRef}
            onScroll={onScroll}
            role="listbox"
            aria-label={`${folderTitle} conversations`}
          >
            {visible.length === 0 ? (
              <div className="inbox-empty">Nothing here.</div>
            ) : (
              <div className="vlist-spacer" style={{ height: vlist.totalHeight }}>
                <div className="vlist-window" style={{ transform: `translateY(${vlist.offsetTop}px)` }}>
                  {visible.slice(vlist.range.start, vlist.range.end).map((thread) => (
                    <div key={thread.id} className="vrow" style={{ height: ROW_HEIGHT }}>
                      <ThreadRow thread={thread} onClick={(e) => onRowClick(e, thread.id)} />
                    </div>
                  ))}
                </div>
              </div>
            )}
            {threadsHasMore && !activeLabel ? (
              <div className="list-sentinel">{threadsLoadingMore ? 'Loading…' : ''}</div>
            ) : null}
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
      <button type="button" className="btn-reset bb-clear" onClick={() => clearSelection()}>
        Cancel
      </button>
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
