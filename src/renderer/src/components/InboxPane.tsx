import { useStore } from '../store'
import { relTime } from './util'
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
  const activeLabel = useStore((s) => s.activeLabel)
  const selectedThreadId = useStore((s) => s.selectedThreadId)
  const surfaced = useStore((s) => s.surfaced)
  const inboxWidth = useStore((s) => s.inboxWidth)
  const drafts = useStore((s) => s.drafts)
  const setActiveLabel = useStore((s) => s.setActiveLabel)
  const selectThread = useStore((s) => s.selectThread)
  const openCompose = useStore((s) => s.openCompose)
  const openDraft = useStore((s) => s.openDraft)

  const firstName = (accounts[0]?.displayName ?? 'there').trim().split(/\s+/)[0]
  const folderTitle = activeFolder ? FOLDER_TITLES[activeFolder] : 'All mail'
  const isDrafts = activeFolder === 'drafts'

  const visible = activeLabel
    ? threads.filter((t) => t.labels.some((l) => l.name === activeLabel))
    : threads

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
            <span className="count">{activeLabel ? `Showing ${visible.length}` : 'Showing all'}</span>
          </nav>

          <div className="list">
            {visible.map((thread) => {
              const primary = aiLabel(thread)
              const variant = labelVariant(primary?.name)
              const sender =
                thread.participants[0]?.name || thread.participants[0]?.email || 'Unknown'
              const isSurfaced = surfaced.includes(thread.id)
              const classes =
                'mail' +
                (thread.unreadCount > 0 ? ' unread' : '') +
                (isSurfaced ? ' surfaced' : '') +
                (selectedThreadId === thread.id ? ' opened' : '')
              return (
                <article
                  key={thread.id}
                  className={classes}
                  onClick={() => void selectThread(thread.id)}
                >
                  {primary ? <div className={'label ' + variant}>{primary.name}</div> : null}
                  <span className="cite-tag">↗ cited in chat</span>
                  <div className="row">
                    <span className="sender">{sender}</span>
                    <span className="subject">{thread.subject || '(no subject)'}</span>
                    <span className="time">{relTime(thread.lastDate)}</span>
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
