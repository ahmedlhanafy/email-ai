import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { invoke } from '../ipc/client'
import { EmailBody } from './EmailBody'
import { AutoReplyCard } from './AutoReplyCard'
import { SnoozeButton } from './SnoozeMenu'
import { replyPrefill, replyAllPrefill, forwardPrefill } from './util'
import { WELL_KNOWN_FOLDERS } from '@shared/domain/model'
import type { Message, MessageLabel, Attachment, WellKnownFolder } from '@shared/domain/model'

function aiLabel(message: Message): MessageLabel | null {
  return message.labels.find((l) => l.source === 'ai') ?? null
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB']
  let n = bytes
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
}

function attachmentIcon(mimeType: string): string {
  const m = (mimeType || '').toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m === 'application/pdf') return 'PDF'
  if (m.startsWith('audio/')) return 'audio'
  if (m.startsWith('video/')) return 'video'
  if (m.includes('zip') || m.includes('compressed') || m.includes('tar')) return 'archive'
  if (m.includes('spreadsheet') || m.includes('excel') || m.includes('csv')) return 'sheet'
  if (m.includes('word') || m.includes('document')) return 'doc'
  return 'file'
}

export function DetailPane(): JSX.Element {
  const detail = useStore((s) => s.detail)
  const labels = useStore((s) => s.labels)
  const accounts = useStore((s) => s.accounts)
  const setFlags = useStore((s) => s.setFlags)
  const archiveThread = useStore((s) => s.archiveThread)
  const trashThread = useStore((s) => s.trashThread)
  const deleteThread = useStore((s) => s.deleteThread)
  const markSpam = useStore((s) => s.markSpam)
  const notSpam = useStore((s) => s.notSpam)
  const moveThread = useStore((s) => s.moveThread)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const applyLabel = useStore((s) => s.applyLabel)
  const removeLabel = useStore((s) => s.removeLabel)
  const downloadAttachment = useStore((s) => s.downloadAttachment)
  const openCompose = useStore((s) => s.openCompose)
  const draftReply = useStore((s) => s.draftReply)
  const draftingReply = useStore((s) => s.draftingReply)
  const drafts = useStore((s) => s.drafts)
  const openDraft = useStore((s) => s.openDraft)
  const discardDraft = useStore((s) => s.discardDraft)

  if (!detail) {
    return (
      <section className="detail" style={{ display: 'flex' }}>
        <div className="detail-empty">
          <div className="detail-empty-inner">
            <p>Select a conversation to read it here.</p>
          </div>
        </div>
      </section>
    )
  }

  const userLabels = labels.filter((l) => l.kind === 'user')
  const threadSubject = detail.thread.subject || '(no subject)'
  const threadId = detail.thread.id
  // Reply targets the latest message in the thread (rendered first/top, see `ordered`).
  const lastMessage = detail.messages[detail.messages.length - 1]
  const inSpam = lastMessage?.folder === 'spam'

  const onReply = (): void => {
    if (lastMessage) openCompose('reply', replyPrefill(lastMessage, threadSubject))
  }
  const onReplyAll = (): void => {
    if (!lastMessage) return
    const mine = accounts.find((a) => a.id === lastMessage.accountId)?.aliases ?? []
    openCompose('reply', replyAllPrefill(lastMessage, threadSubject, mine))
  }
  const onForward = async (): Promise<void> => {
    if (!lastMessage) return
    // Carry the original attachments by fetching their bytes (base64) so they can be re-sent.
    const carried = await Promise.all(
      lastMessage.attachments.map(async (a) => {
        const { filename, mimeType, data } = await invoke('mail:getAttachment', {
          messageId: lastMessage.id,
          attachmentId: a.id
        })
        return { filename, mimeType, data }
      })
    )
    openCompose('forward', forwardPrefill(lastMessage, threadSubject, carried))
  }

  // Render newest message first (reversed view for display only; reply still targets lastMessage).
  const ordered = [...detail.messages].reverse()
  // Pending reply/forward drafts saved against this thread — surfaced atop the (newest-first) thread.
  const threadDrafts = drafts.filter((d) => d.threadId === threadId)

  return (
    <section className="detail" style={{ display: 'flex' }}>
      <div className="detail-bar">
        {/* Primary actions (reply family) sit left; secondary (archive/snooze/more) push right. */}
        <div className="d-actions">
          <button type="button" className="btn-reset" onClick={onReply}>
            Reply
          </button>
          <button type="button" className="btn-reset" onClick={onReplyAll}>
            Reply all
          </button>
          <button
            type="button"
            className="btn-reset"
            disabled={draftingReply}
            title="Stream an AI-suggested reply into a new reply draft (editable)"
            style={draftingReply ? { opacity: 0.6 } : undefined}
            onClick={() => void draftReply(threadId)}
          >
            {draftingReply ? 'Drafting…' : 'Smart reply'}
          </button>
          <button type="button" className="btn-reset" onClick={() => void onForward()}>
            Forward
          </button>
        </div>
        <div className="d-actions">
          {lastMessage ? (
            <>
              <button
                type="button"
                className="btn-reset"
                aria-pressed={lastMessage.isStarred}
                aria-label={lastMessage.isStarred ? 'Unstar conversation' : 'Star conversation'}
                onClick={() =>
                  void setFlags(lastMessage.id, { isStarred: !lastMessage.isStarred })
                }
              >
                {lastMessage.isStarred ? 'Starred' : 'Star'}
              </button>
              <button
                type="button"
                className="btn-reset"
                aria-label={
                  lastMessage.isRead ? 'Mark conversation unread' : 'Mark conversation read'
                }
                onClick={() => void setFlags(lastMessage.id, { isRead: !lastMessage.isRead })}
              >
                {lastMessage.isRead ? 'Mark unread' : 'Mark read'}
              </button>
            </>
          ) : null}
          <button type="button" className="btn-reset" onClick={() => void archiveThread(threadId)}>
            Archive
          </button>
          <SnoozeButton align="right" onPick={(untilMs) => void snoozeThread(threadId, untilMs)} />
          <MoreMenu
            inSpam={inSpam}
            onTrash={() => void trashThread(threadId)}
            onDelete={() => void deleteThread(threadId)}
            onToggleSpam={() => void (inSpam ? notSpam(threadId) : markSpam(threadId))}
            onMove={(folder) => void moveThread(threadId, folder)}
          />
        </div>
      </div>

      <div className="detail-scroll">
        <AutoReplyCard threadId={threadId} />
        {threadDrafts.length > 0 ? (
          <div className="d-drafts">
            {threadDrafts.map((d) => (
              <div key={d.id} className="d-draft">
                <span className="d-draft-tag">Draft</span>
                <span className="d-draft-body">
                  {d.bodyText.trim() || d.subject || 'No content'}
                </span>
                <span className="d-draft-acts">
                  <button type="button" className="row-act" onClick={() => void openDraft(d.id)}>
                    Continue
                  </button>
                  <button
                    type="button"
                    className="row-act"
                    title="Delete this draft"
                    onClick={() => void discardDraft(d.id)}
                  >
                    Dismiss
                  </button>
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {/* Messages render newest-first (top), so index 0 is the latest message. */}
        {ordered.map((m, i) => {
          const label = aiLabel(m)
          const labelClass = 'd-label' + (label?.name === 'Action needed' ? ' action' : '')
          const fromName = m.from.name || m.from.email
          return (
            <div key={m.id} className="d-message">
              {label ? (
                <div
                  className={labelClass}
                  style={
                    label.color ? ({ ['--dot']: label.color } as React.CSSProperties) : undefined
                  }
                >
                  {label.name}
                  <button
                    type="button"
                    className="btn-reset d-label-x"
                    aria-label={`Remove label ${label.name}`}
                    onClick={() => void removeLabel(m.id, label.labelId)}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>
              ) : null}
              <h1 className="d-subj">{i === 0 ? threadSubject : m.subject || threadSubject}</h1>
              <div className="d-meta">
                <div className="d-from">
                  <span className="d-name">{fromName}</span>
                  <span className="d-email">{m.from.email}</span>
                </div>
                <div className="d-time">{new Date(m.date).toLocaleString()}</div>
              </div>
              <div className="d-to" style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                <span>to me</span>
                {userLabels.length > 0 ? (
                  <select
                    defaultValue=""
                    aria-label="Add label to message"
                    onChange={(e) => {
                      const id = e.target.value
                      if (id) void applyLabel(m.id, id as Message['labels'][number]['labelId'])
                      e.currentTarget.value = ''
                    }}
                    className="d-label-select"
                  >
                    <option value="">+ label</option>
                    {userLabels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
              <div className="d-rule"></div>
              <EmailBody
                bodyHtml={m.bodyHtml}
                bodyText={m.bodyText.trim().length > 0 ? m.bodyText : m.snippet}
              />
              {m.attachments.length > 0 ? (
                <AttachmentList
                  attachments={m.attachments}
                  onDownload={(attachmentId) => void downloadAttachment(m.id, attachmentId)}
                />
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Folders a thread can be moved into from the detail bar (sent/drafts aren't move targets). */
const MOVE_TARGETS = WELL_KNOWN_FOLDERS.filter(
  (f) => f !== 'sent' && f !== 'drafts'
) as readonly WellKnownFolder[]

/**
 * The detail-bar overflow: a "More ▾" trigger toggling a popover of the secondary actions (trash,
 * delete, spam) plus a flat "Move to" folder list. Keeps the bar to the few primary actions while
 * the rest stay one click away. Closes on pick, outside click, or Escape (mirrors SnoozeMenu).
 */
function MoreMenu({
  inSpam,
  onTrash,
  onDelete,
  onToggleSpam,
  onMove
}: {
  inSpam: boolean
  onTrash: () => void
  onDelete: () => void
  onToggleSpam: () => void
  onMove: (folder: WellKnownFolder) => void
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    // Defer the doc listener so the opening click doesn't immediately close the menu.
    const id = window.setTimeout(() => document.addEventListener('mousedown', onDoc), 0)
    document.addEventListener('keydown', onKey, true)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const act = (fn: () => void) => (): void => {
    fn()
    setOpen(false)
  }

  return (
    <span className="snooze-wrap" ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn-reset"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="More actions"
        onClick={(e: React.MouseEvent) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
      >
        More <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div
          className="snooze-menu right"
          role="menu"
          aria-label="More actions"
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" role="menuitem" className="snooze-opt" onClick={act(onTrash)}>
            <span className="so-label">Trash</span>
          </button>
          <button type="button" role="menuitem" className="snooze-opt" onClick={act(onDelete)}>
            <span className="so-label">Delete</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="snooze-opt"
            onClick={act(onToggleSpam)}
          >
            <span className="so-label">{inSpam ? 'Not spam' : 'Mark as spam'}</span>
          </button>
          <div className="menu-head" role="presentation">
            Move to
          </div>
          {MOVE_TARGETS.map((f) => (
            <button
              key={f}
              type="button"
              role="menuitem"
              className="snooze-opt"
              onClick={act(() => onMove(f))}
            >
              <span className="so-label">{f}</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  )
}

function AttachmentList({
  attachments,
  onDownload
}: {
  attachments: Attachment[]
  onDownload: (attachmentId: string) => void
}): JSX.Element {
  return (
    <div className="d-attachments">
      <div className="d-att-head">
        {attachments.length} attachment{attachments.length === 1 ? '' : 's'}
      </div>
      <div className="d-att-list">
        {attachments.map((a) => {
          const size = formatSize(a.size)
          return (
            <button
              key={a.id}
              type="button"
              className="d-att"
              title={`Download ${a.filename}`}
              onClick={() => onDownload(a.id)}
            >
              <span className="d-att-icon">{attachmentIcon(a.mimeType)}</span>
              <span className="d-att-main">
                <span className="d-att-name">{a.filename || 'attachment'}</span>
                <span className="d-att-meta">
                  {size}
                  {size && a.mimeType ? ' · ' : ''}
                  {a.mimeType}
                </span>
              </span>
              <span className="d-att-dl">↓</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
