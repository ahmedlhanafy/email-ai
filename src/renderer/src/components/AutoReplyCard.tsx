import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import type { ThreadId } from '@shared/domain/ids'

/**
 * Inline, clearly-marked "AI draft" card surfaced atop an action-needed inbox thread. Reads the
 * single live `autoReply` slice from the store; renders nothing unless that slice targets THIS
 * thread. Distinct from the "Smart reply" button (which streams into the compose overlay) — this
 * card classifies, then drafts a reply with the account signature already integrated, then lets the
 * user edit/send/dismiss it in place.
 *
 * Status drives the surface:
 *   classifying → a subtle shimmer pill ("AI is reading this thread…")
 *   drafting    → the dashed card, streaming text + a blinking caret (read-only while it streams)
 *   ready/sending → the dashed card with an auto-growing editable textarea + Send/Discard/Open acts
 */
export function AutoReplyCard({ threadId }: { threadId: ThreadId }): JSX.Element | null {
  const autoReply = useStore((s) => s.autoReply)
  const setAutoReplyText = useStore((s) => s.setAutoReplyText)
  const sendAutoReply = useStore((s) => s.sendAutoReply)
  const openAutoReplyInComposer = useStore((s) => s.openAutoReplyInComposer)
  const dismissAutoReply = useStore((s) => s.dismissAutoReply)

  const editRef = useRef<HTMLTextAreaElement>(null)

  const status = autoReply?.status
  const text = autoReply?.text ?? ''
  const editable = status === 'ready' || status === 'sending'

  // Auto-grow the textarea to fit its content (on mount and whenever the bound text changes, e.g.
  // when drafting finishes and seeds the editor, or after an external edit).
  useEffect(() => {
    if (!editable) return
    const el = editRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [editable, text])

  // When the draft finishes streaming and becomes editable, drop the cursor into the textarea so the
  // user can immediately tweak it without a second click. Only fire once per transition into 'ready'.
  useEffect(() => {
    if (status !== 'ready') return
    const el = editRef.current
    if (!el) return
    el.focus()
    const len = el.value.length
    try {
      el.setSelectionRange(len, len)
    } catch {
      /* ignore */
    }
  }, [status])

  if (!autoReply || autoReply.threadId !== threadId) return null

  if (status === 'classifying') {
    return (
      <div className="auto-reply-pill" role="status" aria-live="polite">
        <span>AI is reading this thread…</span>
      </div>
    )
  }

  return (
    <div
      className="auto-reply-card"
      role="group"
      aria-label="AI draft reply"
      aria-live="polite"
      aria-busy={status === 'drafting'}
    >
      <div className="auto-reply-badge">
        <span className="auto-reply-spark" aria-hidden="true">
          ✦
        </span>
        AI draft
        {status === 'drafting' ? (
          <span style={{ marginLeft: 8, opacity: 0.7, letterSpacing: 0, textTransform: 'none', fontWeight: 400 }}>
            drafting…
          </span>
        ) : null}
      </div>

      {status === 'drafting' ? (
        <div className="auto-reply-body">
          {text}
          <span className="auto-reply-caret" aria-hidden="true">
            ▍
          </span>
        </div>
      ) : (
        <>
          <textarea
            ref={editRef}
            className="auto-reply-edit"
            aria-label="AI draft reply text"
            value={text}
            rows={1}
            onChange={(e) => {
              setAutoReplyText(e.target.value)
              const el = e.currentTarget
              el.style.height = 'auto'
              el.style.height = `${el.scrollHeight}px`
            }}
          />
          <div className="auto-reply-acts" role="group" aria-label="AI draft actions">
            <button
              type="button"
              className="auto-reply-send"
              aria-label={status === 'sending' ? 'Sending AI draft reply' : 'Send AI draft reply'}
              disabled={status === 'sending' || text.trim().length === 0}
              onClick={() => void sendAutoReply()}
            >
              {status === 'sending' ? 'Sending…' : 'Send'}
            </button>
            <button
              type="button"
              className="btn-reset"
              aria-label="Discard AI draft reply"
              onClick={() => dismissAutoReply()}
            >
              Discard
            </button>
            <button
              type="button"
              className="btn-reset"
              aria-label="Open AI draft reply in composer"
              onClick={() => openAutoReplyInComposer()}
            >
              Open in composer
            </button>
          </div>
        </>
      )}
    </div>
  )
}
