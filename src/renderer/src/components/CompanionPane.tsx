import { useState } from 'react'
import { useStore } from '../store'
import { relTime } from './util'
import type { Citation } from '@shared/domain/ask'

const SUGGESTIONS = [
  'What’s still awaiting my reply?',
  'How much did I spend this month?',
  'What’s on Friday?'
]

function CitationCard({ citation }: { citation: Citation }): JSX.Element {
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)
  const labelLine = `${relTime(citation.date)}`
  return (
    <button
      type="button"
      className="btn-reset cardref"
      onClick={() => void openThreadAndSurface(citation.threadId)}
    >
      <div className="cr-top">
        <span className="cr-from">{citation.from}</span>
        <span className="cr-label">{labelLine}</span>
      </div>
      <div className="cr-subj">{citation.subject}</div>
      <div className="cr-arrow">↗ open in inbox</div>
    </button>
  )
}

export function CompanionPane(): JSX.Element {
  const catchup = useStore((s) => s.catchup)
  const chat = useStore((s) => s.chat)
  const chatAsking = useStore((s) => s.chatAsking)
  const companionFull = useStore((s) => s.companionFull)
  const setCompanionFull = useStore((s) => s.setCompanionFull)
  const setCompanion = useStore((s) => s.setCompanion)
  const sendChat = useStore((s) => s.sendChat)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)

  const [draft, setDraft] = useState('')

  const now = new Date()
  const daystamp = `${now.toLocaleDateString(undefined, { weekday: 'long' })} · ${now.toLocaleDateString(
    undefined,
    { month: 'long', day: 'numeric' }
  )}`

  const submit = (): void => {
    const q = draft.trim()
    if (!q) return
    setDraft('')
    void sendChat(q)
  }

  return (
    <>
      <div className="comp-head">
        <div className="eyebrow">Companion</div>
        <div className="title-row">
          <h2>Beside your mail</h2>
          <div className="comp-head-right">
            <span className="status">{chatAsking ? 'thinking…' : 'caught up'}</span>
            <button
              type="button"
              className="btn-reset comp-expand"
              aria-label={companionFull ? 'Collapse companion' : 'Expand companion'}
              title={companionFull ? 'Collapse' : 'Expand'}
              onClick={() => setCompanionFull(!companionFull)}
            >
              {companionFull ? '⤡' : '⤢'}
            </button>
            <button
              type="button"
              className="btn-reset comp-close"
              aria-label="Hide companion"
              title="Hide companion"
              onClick={() => setCompanion(false)}
            >
              ✕
            </button>
          </div>
        </div>
      </div>

      <div className="thread">
        <div className="daystamp">
          <span>{daystamp}</span>
        </div>

        <div className="msg bot">
          <div className="who">Companion</div>
          <div className="body">
            {catchup ? (
              <>
                <p>{catchup.summary}</p>
                <div className="brief">
                  {catchup.groups.map((g) => (
                    <div className="brief-sec" key={g.key}>
                      <div className="h">
                        <span>{g.title}</span>
                        <span className="n">{g.items.length}</span>
                      </div>
                      {g.items.map((item) => (
                        <button
                          type="button"
                          className="btn-reset brief-item"
                          key={item.messageId}
                          onClick={() => void openThreadAndSurface(item.threadId)}
                        >
                          <span className="b-mark">—</span>
                          <span className="b-main">
                            <span className="b-name">{item.from}</span>{' '}
                            <span className="b-sub">{item.subject}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
                <p style={{ marginTop: 13 }}>Want me to start anywhere? Ask me below.</p>
              </>
            ) : (
              <p>Catching you up…</p>
            )}
          </div>
        </div>

        {chat.map((turn) =>
          turn.role === 'user' ? (
            <div className="msg user" key={turn.id}>
              <div className="bubble">{turn.content}</div>
            </div>
          ) : (
            <div className="msg bot" key={turn.id}>
              <div className="who">Companion</div>
              <div className="body">
                {turn.pending ? (
                  <p>typing…</p>
                ) : (
                  <p>{turn.content}</p>
                )}
                {turn.citations?.map((c) => (
                  <CitationCard key={c.messageId} citation={c} />
                ))}
              </div>
            </div>
          )
        )}
      </div>

      <div className="composer">
        <div className="suggest">
          {SUGGESTIONS.map((text) => (
            <button className="chip" key={text} onClick={() => void sendChat(text)}>
              {text}
            </button>
          ))}
        </div>
        <div className="input-wrap">
          <input
            type="text"
            placeholder="Ask about your mail…"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
          <button type="button" className="btn-reset send" onClick={submit}>
            Ask ↵
          </button>
        </div>
        <div className="typing-hint">Asking surfaces the relevant mail on the left</div>
      </div>
    </>
  )
}
