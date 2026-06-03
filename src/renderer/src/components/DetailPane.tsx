import { useStore } from '../store'
import type { Message } from '@shared/domain/model'

function aiLabelName(message: Message): string | null {
  const ai = message.labels.find((l) => l.source === 'ai')
  return ai ? ai.name : null
}

function bodyParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
}

export function DetailPane(): JSX.Element {
  const detail = useStore((s) => s.detail)
  const labels = useStore((s) => s.labels)
  const closeDetail = useStore((s) => s.closeDetail)
  const setFlags = useStore((s) => s.setFlags)
  const applyLabel = useStore((s) => s.applyLabel)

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

  return (
    <section className="detail" style={{ display: 'flex' }}>
      <div className="detail-bar">
        <span className="d-close" onClick={() => closeDetail()}>
          ← Inbox
        </span>
        <div className="d-actions">
          <span>Reply</span>
          <span>Archive</span>
          <span>Label</span>
        </div>
      </div>

      <div className="detail-scroll">
        {detail.messages.map((m, i) => {
          const label = aiLabelName(m)
          const labelClass = 'd-label' + (label === 'Action needed' ? ' action' : '')
          const fromName = m.from.name || m.from.email
          const paras = bodyParagraphs(m.bodyText)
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
                <span
                  style={{ cursor: 'pointer' }}
                  onClick={() => void setFlags(m.id, { isStarred: !m.isStarred })}
                >
                  {m.isStarred ? '★ starred' : '☆ star'}
                </span>
                <span
                  style={{ cursor: 'pointer' }}
                  onClick={() => void setFlags(m.id, { isRead: !m.isRead })}
                >
                  {m.isRead ? 'mark unread' : 'mark read'}
                </span>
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
              <div className="d-body">
                {paras.length > 0 ? (
                  paras.map((p, idx) => <p key={idx}>{p}</p>)
                ) : (
                  <p>{m.snippet}</p>
                )}
              </div>
            </div>
          )
        })}

        <div className="d-reply">
          <span className="ph">Reply…</span>
          <span className="send">↵</span>
        </div>
      </div>
    </section>
  )
}
