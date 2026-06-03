import { useStore } from '../store'
import { invoke } from '../ipc/client'
import { EmailBody } from './EmailBody'
import { SnoozeButton } from './SnoozeMenu'
import { replyPrefill, replyAllPrefill, forwardPrefill } from './util'
import type { Message, Attachment } from '@shared/domain/model'

function aiLabelName(message: Message): string | null {
  const ai = message.labels.find((l) => l.source === 'ai')
  return ai ? ai.name : null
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
  if (m.startsWith('image/')) return '🖼'
  if (m === 'application/pdf') return '📄'
  if (m.startsWith('audio/')) return '🎵'
  if (m.startsWith('video/')) return '🎬'
  if (m.includes('zip') || m.includes('compressed') || m.includes('tar')) return '🗜'
  if (m.includes('spreadsheet') || m.includes('excel') || m.includes('csv')) return '📊'
  if (m.includes('word') || m.includes('document')) return '📝'
  return '📎'
}

export function DetailPane(): JSX.Element {
  const detail = useStore((s) => s.detail)
  const labels = useStore((s) => s.labels)
  const accounts = useStore((s) => s.accounts)
  const closeDetail = useStore((s) => s.closeDetail)
  const setFlags = useStore((s) => s.setFlags)
  const archiveThread = useStore((s) => s.archiveThread)
  const trashThread = useStore((s) => s.trashThread)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const applyLabel = useStore((s) => s.applyLabel)
  const downloadAttachment = useStore((s) => s.downloadAttachment)
  const openCompose = useStore((s) => s.openCompose)
  const draftReply = useStore((s) => s.draftReply)
  const draftingReply = useStore((s) => s.draftingReply)

  if (!detail) {
    return (
      <section className="detail" style={{ display: 'flex' }}>
        <div className="detail-empty">
          <div className="detail-empty-inner">
            <div className="de-mark">✉</div>
            <p>Select a conversation to read it here.</p>
          </div>
        </div>
      </section>
    )
  }

  const userLabels = labels.filter((l) => l.kind === 'user')
  const threadSubject = detail.thread.subject || '(no subject)'
  const threadId = detail.thread.id
  // Reply targets the latest message in the thread (last rendered).
  const lastMessage = detail.messages[detail.messages.length - 1]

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

  return (
    <section className="detail" style={{ display: 'flex' }}>
      <div className="detail-bar">
        <button type="button" className="btn-reset d-close" onClick={() => closeDetail()}>
          ← Inbox
        </button>
        <div className="d-actions">
          <button type="button" className="btn-reset" onClick={onReply}>
            Reply
          </button>
          <button type="button" className="btn-reset" onClick={onReplyAll}>
            Reply all
          </button>
          <button type="button" className="btn-reset" onClick={() => void onForward()}>
            Forward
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
          <span className="d-sep" aria-hidden="true">
            ·
          </span>
          <button type="button" className="btn-reset" onClick={() => void archiveThread(threadId)}>
            Archive
          </button>
          <button type="button" className="btn-reset" onClick={() => void trashThread(threadId)}>
            Trash
          </button>
          <SnoozeButton align="right" onPick={(untilMs) => void snoozeThread(threadId, untilMs)} />
        </div>
      </div>

      <div className="detail-scroll">
        {detail.messages.map((m, i) => {
          const label = aiLabelName(m)
          const labelClass = 'd-label' + (label === 'Action needed' ? ' action' : '')
          const fromName = m.from.name || m.from.email
          return (
            <div key={m.id} style={i > 0 ? { marginTop: 40 } : undefined}>
              {label ? <div className={labelClass}>{label}</div> : null}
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
                <button
                  type="button"
                  className="btn-reset"
                  aria-pressed={m.isStarred}
                  onClick={() => void setFlags(m.id, { isStarred: !m.isStarred })}
                >
                  {m.isStarred ? '★ starred' : '☆ star'}
                </button>
                <button
                  type="button"
                  className="btn-reset"
                  onClick={() => void setFlags(m.id, { isRead: !m.isRead })}
                >
                  {m.isRead ? 'mark unread' : 'mark read'}
                </button>
                {userLabels.length > 0 ? (
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const id = e.target.value
                      if (id) void applyLabel(m.id, id as Message['labels'][number]['labelId'])
                      e.currentTarget.value = ''
                    }}
                    style={{ fontSize: 12, color: 'var(--gray-1)' }}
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
                messageId={m.id}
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

        <button type="button" className="btn-reset d-reply" onClick={onReply}>
          <span className="ph">Reply…</span>
          <span className="send">↵</span>
        </button>
      </div>
    </section>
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
