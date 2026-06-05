import { useEffect, useRef } from 'react'
import { useStore } from '../store'
import { RichTextEditor } from './RichTextEditor'
import { RecipientField } from './RecipientField'
import { htmlToPlainText } from './richText'
import type { ComposeAttachment, ComposeAssistKind } from '@shared/ipc/contract'
import type { AccountId } from '@shared/domain/ids'

const overlayCard: React.CSSProperties = {
  position: 'absolute',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  width: 640,
  maxWidth: 'calc(100% - 64px)',
  maxHeight: 'calc(100% - 80px)',
  display: 'flex',
  flexDirection: 'column',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 14,
  boxShadow: 'var(--drawer-shadow)',
  zIndex: 91
}

const headStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  padding: '20px 24px 14px',
  borderBottom: '1px solid var(--line-soft)'
}

const titleStyle: React.CSSProperties = {
  fontFamily: 'var(--serif)',
  fontSize: 20,
  fontWeight: 500
}

const bodyScroll: React.CSSProperties = {
  flex: 1,
  overflowY: 'auto',
  padding: '4px 24px'
}

const rowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  borderBottom: '1px solid var(--line-soft)',
  padding: '10px 0'
}

const labelStyle: React.CSSProperties = {
  flex: '0 0 64px',
  fontSize: 11,
  letterSpacing: '.1em',
  textTransform: 'uppercase',
  color: 'var(--gray-2)'
}

const fieldInput: React.CSSProperties = {
  flex: 1,
  border: 'none',
  outline: 'none',
  background: 'transparent',
  fontFamily: 'var(--sans)',
  fontSize: 13.5,
  color: 'var(--ink)'
}

const footStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 14,
  padding: '14px 24px',
  borderTop: '1px solid var(--line-soft)'
}

const sendBtn: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 12.5,
  fontWeight: 600,
  color: 'var(--on-ink)',
  background: 'var(--ink)',
  border: '1px solid var(--ink)',
  borderRadius: 8,
  padding: '7px 18px',
  cursor: 'pointer'
}

const ghostBtn: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 12.5,
  fontWeight: 500,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 8,
  padding: '7px 14px',
  cursor: 'pointer'
}

const assistBarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 6,
  padding: '10px 0 8px'
}

const assistBtn: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 11.5,
  fontWeight: 500,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 7,
  padding: '4px 10px',
  cursor: 'pointer'
}

function readFileAsBase64(file: File): Promise<ComposeAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.onload = () => {
      const result = String(reader.result)
      // strip the data:*;base64, prefix
      const comma = result.indexOf(',')
      resolve({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        data: comma >= 0 ? result.slice(comma + 1) : result
      })
    }
    reader.readAsDataURL(file)
  })
}

const MODE_TITLE: Record<string, string> = {
  new: 'New message',
  reply: 'Reply',
  forward: 'Forward'
}

const ASSIST_LABEL: Record<ComposeAssistKind, string> = {
  generate: 'Write with AI',
  improve: 'Improve',
  shorten: 'Shorten',
  formal: 'Formal',
  friendly: 'Friendly',
  grammar: 'Fix grammar'
}

export function ComposeOverlay({ windowed }: { windowed?: boolean }): JSX.Element | null {
  const compose = useStore((s) => s.compose)
  const accounts = useStore((s) => s.accounts)
  const composeBusy = useStore((s) => s.composeBusy)
  const composeError = useStore((s) => s.composeError)
  const updateCompose = useStore((s) => s.updateCompose)
  const closeCompose = useStore((s) => s.closeCompose)
  const popOutCompose = useStore((s) => s.popOutCompose)
  const popInCompose = useStore((s) => s.popInCompose)
  const saveDraft = useStore((s) => s.saveDraft)
  const send = useStore((s) => s.send)
  const discardDraft = useStore((s) => s.discardDraft)
  const draftReply = useStore((s) => s.draftReply)
  const draftingReply = useStore((s) => s.draftingReply)
  const aiStatus = useStore((s) => s.aiStatus)
  const composeAssist = useStore((s) => s.composeAssist)
  const composeAssisting = useStore((s) => s.composeAssisting)
  const composeAssistKind = useStore((s) => s.composeAssistKind)

  const fileRef = useRef<HTMLInputElement>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A monotonically-increasing signature of the editable fields; drives the debounced autosave.
  const dirtySig = compose
    ? [
        compose.accountId,
        compose.to,
        compose.cc,
        compose.bcc,
        compose.subject,
        compose.bodyHtml,
        compose.attachments.length
      ].join('')
    : null

  // Debounced (~1s) autosave while editing. Skip the very first render of a freshly-opened
  // composer so opening an existing draft doesn't immediately re-save it.
  const firstRef = useRef(true)
  const composeOpen = compose !== null
  useEffect(() => {
    if (!composeOpen) {
      firstRef.current = true
      return
    }
    if (firstRef.current) {
      firstRef.current = false
      return
    }
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      void saveDraft()
    }, 1000)
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirtySig, composeOpen])

  if (!compose) return null

  const aliases = accounts.find((a) => a.id === compose.accountId)?.aliases ?? []

  const bodyEmpty = htmlToPlainText(compose.bodyHtml).trim().length === 0
  const fallbackTip = aiStatus && !aiStatus.chatAvailable
  const rewriteTip = fallbackTip
    ? 'Uses a templated fallback (no chat backend reachable)'
    : undefined

  const runAssist = (kind: ComposeAssistKind): void => {
    if (composeAssisting) return
    if (kind === 'generate') {
      const answer = window.prompt('What should this email say?', '')
      if (answer === null) return
      void composeAssist('generate', answer)
      return
    }
    void composeAssist(kind)
  }

  const onAttach = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return
    const added = await Promise.all(Array.from(files).map(readFileAsBase64))
    updateCompose({ attachments: [...compose.attachments, ...added] })
  }

  const windowedCard: React.CSSProperties = {
    position: 'static',
    transform: 'none',
    width: '100%',
    maxWidth: 'none',
    height: '100vh',
    maxHeight: 'none',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--paper)',
    border: 'none',
    borderRadius: 0,
    boxShadow: 'none',
    zIndex: 'auto'
  }

  return (
    <>
      {windowed ? null : (
        <div
          className="scrim show"
          style={{ zIndex: 90 }}
          onClick={() => void closeCompose()}
        ></div>
      )}
      <div style={windowed ? windowedCard : overlayCard}>
        <div style={headStyle} className={windowed ? 'compose-win-head' : undefined}>
          <div style={titleStyle}>{MODE_TITLE[compose.mode] ?? 'New message'}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              style={ghostBtn}
              onClick={() => void (windowed ? popInCompose() : popOutCompose())}
            >
              {windowed ? 'Return to main window' : 'Open in new window'}
            </button>
            <button
              type="button"
              className="btn-reset"
              style={{ fontSize: 12.5, color: 'var(--gray-1)' }}
              onClick={() => void closeCompose()}
            >
              Close
            </button>
          </div>
        </div>

        <div style={bodyScroll}>
          {accounts.length > 1 || aliases.length > 1 ? (
            <div style={rowStyle}>
              <label style={labelStyle}>From</label>
              <select
                value={compose.accountId}
                onChange={(e) => updateCompose({ accountId: e.target.value as AccountId })}
                style={{ ...fieldInput, cursor: 'pointer' }}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} · {a.email}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <RecipientField
            label="To"
            value={compose.to}
            placeholder="name@example.com, …"
            accountId={compose.accountId}
            onChange={(to) => updateCompose({ to })}
            right={
              !compose.showCcBcc ? (
                <button
                  type="button"
                  className="btn-reset"
                  style={{ fontSize: 11.5, color: 'var(--gray-1)' }}
                  onClick={() => updateCompose({ showCcBcc: true })}
                >
                  Cc/Bcc
                </button>
              ) : null
            }
          />

          {compose.showCcBcc ? (
            <>
              <RecipientField
                label="Cc"
                value={compose.cc}
                accountId={compose.accountId}
                onChange={(cc) => updateCompose({ cc })}
              />
              <RecipientField
                label="Bcc"
                value={compose.bcc}
                accountId={compose.accountId}
                onChange={(bcc) => updateCompose({ bcc })}
              />
            </>
          ) : null}

          <div style={rowStyle}>
            <label style={labelStyle}>Subject</label>
            <input
              style={fieldInput}
              value={compose.subject}
              onChange={(e) => updateCompose({ subject: e.target.value })}
            />
          </div>

          <div style={assistBarStyle}>
            <button
              type="button"
              style={{ ...assistBtn, opacity: composeAssisting ? 0.5 : 1 }}
              disabled={composeAssisting}
              title={
                fallbackTip
                  ? 'Generate a new draft (templated fallback — no chat backend reachable)'
                  : 'Describe the email and let AI draft it'
              }
              onClick={() => runAssist('generate')}
            >
              {ASSIST_LABEL.generate}
            </button>
            {(['improve', 'shorten', 'formal', 'friendly', 'grammar'] as ComposeAssistKind[]).map(
              (kind) => (
                <button
                  key={kind}
                  type="button"
                  style={{ ...assistBtn, opacity: composeAssisting || bodyEmpty ? 0.5 : 1 }}
                  disabled={composeAssisting || bodyEmpty}
                  title={rewriteTip}
                  onClick={() => runAssist(kind)}
                >
                  {ASSIST_LABEL[kind]}
                </button>
              )
            )}
            {composeAssisting ? (
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--gray-1)',
                  fontStyle: 'italic',
                  marginLeft: 4
                }}
              >
                Working…
                {composeAssistKind ? ` (${ASSIST_LABEL[composeAssistKind]})` : ''}
              </span>
            ) : null}
          </div>

          <RichTextEditor
            value={compose.bodyHtml}
            onChange={(html) => updateCompose({ bodyHtml: html })}
            placeholder="Write your message…"
          />

          {compose.attachments.length > 0 ? (
            <div style={{ paddingBottom: 12 }}>
              <div
                style={{
                  fontSize: 10.5,
                  letterSpacing: '.14em',
                  textTransform: 'uppercase',
                  color: 'var(--gray-2)',
                  marginBottom: 8
                }}
              >
                {compose.attachments.length} attachment
                {compose.attachments.length === 1 ? '' : 's'}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {compose.attachments.map((a, i) => (
                  <div
                    key={`${a.filename}-${i}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      border: '1px solid var(--line)',
                      borderRadius: 8,
                      padding: '8px 12px',
                      fontSize: 13
                    }}
                  >
                    <span style={{ flex: 1, minWidth: 0, color: 'var(--ink)' }}>{a.filename}</span>
                    <button
                      type="button"
                      className="btn-reset"
                      aria-label={`Remove attachment ${a.filename}`}
                      style={{ fontSize: 12, color: 'var(--gray-1)' }}
                      onClick={() =>
                        updateCompose({
                          attachments: compose.attachments.filter((_, j) => j !== i)
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {composeError ? (
            <div className="set-status-bad" style={{ fontSize: 12.5, padding: '4px 0 12px' }}>
              {composeError}
            </div>
          ) : null}
        </div>

        <div style={footStyle}>
          <button
            type="button"
            style={{ ...sendBtn, opacity: composeBusy ? 0.6 : 1 }}
            disabled={composeBusy}
            onClick={() => void send()}
          >
            {composeBusy ? 'Sending…' : 'Send'}
          </button>
          <button type="button" style={ghostBtn} onClick={() => void saveDraft()}>
            Save draft
          </button>
          {compose.mode === 'reply' && compose.threadId ? (
            <button
              type="button"
              style={{ ...ghostBtn, opacity: draftingReply ? 0.6 : 1 }}
              disabled={draftingReply}
              title={
                aiStatus && !aiStatus.chatAvailable
                  ? 'Uses a templated draft (no chat backend reachable)'
                  : 'Stream an AI-suggested reply into the body (editable)'
              }
              onClick={() => {
                const threadId = compose.threadId
                if (!threadId) return
                const instruction = window.prompt(
                  'Optional steer for the AI draft (e.g. "keep it short", "decline politely"). Leave blank for a neutral reply:',
                  ''
                )
                // prompt returns null on Cancel — abort; '' means "no instruction".
                if (instruction === null) return
                void draftReply(threadId, instruction)
              }}
            >
              {draftingReply ? 'Drafting…' : 'AI draft'}
            </button>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              void onAttach(e.target.files)
              e.currentTarget.value = ''
            }}
          />
          <button type="button" style={ghostBtn} onClick={() => fileRef.current?.click()}>
            Attach
          </button>
          <div style={{ flex: 1 }}></div>
          <button
            type="button"
            className="btn-reset"
            style={{ fontSize: 12.5, color: 'var(--gray-1)' }}
            onClick={() => void discardDraft()}
          >
            Discard
          </button>
        </div>
      </div>
    </>
  )
}
