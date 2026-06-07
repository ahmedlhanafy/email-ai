import { useEffect, useId, useRef, useState } from 'react'
import { useStore } from '../store'
import { RichTextEditor } from './RichTextEditor'
import { RecipientField } from './RecipientField'
import { htmlToPlainText } from './richText'
import { useFocusTrap } from '../a11y/useFocusTrap'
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
  alignItems: 'center',
  justifyContent: 'space-between',
  height: 46,
  padding: '0 16px 0 24px',
  borderBottom: '1px solid var(--line-soft)'
}

const titleStyle: React.CSSProperties = {
  fontFamily: 'var(--serif)',
  fontSize: 14,
  fontWeight: 500,
  letterSpacing: '.2px',
  lineHeight: '46px'
}

const iconBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  color: 'var(--gray-1)',
  background: 'transparent',
  border: '1px solid var(--line)',
  borderRadius: 7,
  cursor: 'pointer',
  padding: 0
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

type AiMenuItem =
  | { kind: ComposeAssistKind; label: string }
  | { kind: 'draft'; label: string }

const ASSIST_KINDS_FULL: AiMenuItem[] = [
  { kind: 'generate', label: 'Write with AI' },
  { kind: 'improve', label: 'Improve' },
  { kind: 'shorten', label: 'Shorten' },
  { kind: 'formal', label: 'Make formal' },
  { kind: 'friendly', label: 'Make friendly' },
  { kind: 'grammar', label: 'Fix grammar' }
]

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
  const aiMenuRef = useRef<HTMLDivElement>(null)
  const subjectRef = useRef<HTMLInputElement>(null)
  const toRef = useRef<HTMLInputElement>(null)
  const [aiMenuOpen, setAiMenuOpen] = useState(false)
  const dialogTitleId = useId()
  const subjectId = useId()
  const fromId = useId()
  // Pick the most useful field to land on per mode: New → Subject (then user tabs to body); Reply →
  // body (Subject + To are pre-filled, the user is here to write); Forward → To (Subject pre-filled,
  // body has quoted content). Fallback chain handles unmounted/late refs.
  const trapRef = useFocusTrap<HTMLDivElement>(compose !== null && !windowed, () => {
    const mode = compose?.mode
    if (mode === 'reply') {
      // The RichTextEditor renders its body as <div id="compose-editor" contentEditable>.
      return document.getElementById('compose-editor')
    }
    if (mode === 'forward') return toRef.current ?? subjectRef.current
    return subjectRef.current ?? toRef.current
  })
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

  useEffect(() => {
    if (!composeOpen || windowed) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') void closeCompose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [composeOpen, windowed, closeCompose])

  useEffect(() => {
    if (!aiMenuOpen) return
    const onDoc = (e: MouseEvent): void => {
      if (!aiMenuRef.current?.contains(e.target as Node)) setAiMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setAiMenuOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [aiMenuOpen])

  if (!compose) return null

  const aliases = accounts.find((a) => a.id === compose.accountId)?.aliases ?? []

  const bodyEmpty = htmlToPlainText(compose.bodyHtml).trim().length === 0
  const fallbackTip = aiStatus && !aiStatus.chatAvailable
  const rewriteTip = fallbackTip
    ? 'Uses a templated fallback (no chat backend reachable)'
    : undefined
  const aiMenuItems: AiMenuItem[] =
    compose.mode === 'reply' && compose.threadId
      ? [...ASSIST_KINDS_FULL, { kind: 'draft', label: 'Draft a reply…' }]
      : ASSIST_KINDS_FULL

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
      <div
        ref={trapRef}
        role="dialog"
        aria-modal={!windowed}
        aria-labelledby={dialogTitleId}
        style={windowed ? windowedCard : overlayCard}
      >
        <div style={headStyle} className={windowed ? 'compose-win-head' : undefined}>
          <div id={dialogTitleId} style={titleStyle}>
            {MODE_TITLE[compose.mode] ?? 'New message'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              style={iconBtn}
              aria-label={windowed ? 'Return to main window' : 'Open in new window'}
              title={windowed ? 'Return to main window' : 'Open in new window'}
              onClick={() => void (windowed ? popInCompose() : popOutCompose())}
            >
              {windowed ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M7 9v4.5H2.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M2.5 13.5 8 8"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                  <path
                    d="M9.5 3.5h3a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1h-3"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M9 2.5h4.5V7"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M13.5 2.5 8 8"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                  />
                  <path
                    d="M12.5 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1h3"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
            <button
              type="button"
              style={{ ...sendBtn, padding: '5px 14px', opacity: composeBusy ? 0.6 : 1 }}
              disabled={composeBusy}
              onClick={() => void send()}
            >
              {composeBusy ? 'Sending…' : 'Send'}
            </button>
          </div>
        </div>

        <div style={bodyScroll}>
          {accounts.length > 1 || aliases.length > 1 ? (
            <div style={rowStyle}>
              <label htmlFor={fromId} style={labelStyle}>
                From
              </label>
              <select
                id={fromId}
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
            ref={toRef}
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
            <label htmlFor={subjectId} style={labelStyle}>
              Subject
            </label>
            <input
              ref={subjectRef}
              id={subjectId}
              style={fieldInput}
              value={compose.subject}
              onChange={(e) => updateCompose({ subject: e.target.value })}
            />
          </div>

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
          <RichTextEditor
            value={compose.bodyHtml}
            onChange={(html) => updateCompose({ bodyHtml: html })}
            placeholder="Write your message…"
            rightSlot={
              <>
                {composeAssisting ? (
                  <span
                    style={{
                      fontSize: 11,
                      color: 'var(--gray-1)',
                      fontStyle: 'italic',
                      marginRight: 6
                    }}
                  >
                    Working…
                    {composeAssistKind ? ` (${ASSIST_LABEL[composeAssistKind]})` : ''}
                  </span>
                ) : null}
                <div ref={aiMenuRef} style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="rt-btn"
                    aria-haspopup="menu"
                    aria-expanded={aiMenuOpen}
                    disabled={composeAssisting}
                    title={
                      fallbackTip
                        ? 'AI rewrite (templated fallback — no chat backend reachable)'
                        : 'AI rewrites'
                    }
                    style={{ gap: 4, padding: '0 8px', opacity: composeAssisting ? 0.5 : 1 }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setAiMenuOpen((v) => !v)}
                  >
                    <span>Write with AI</span>
                    <svg
                      width="9"
                      height="9"
                      viewBox="0 0 10 10"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path
                        d="M2 4l3 3 3-3"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                  {aiMenuOpen ? (
                    <div
                      role="menu"
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 6px)',
                        right: 0,
                        minWidth: 180,
                        background: 'var(--paper)',
                        border: '1px solid var(--line)',
                        borderRadius: 10,
                        boxShadow: '0 18px 48px rgba(0,0,0,.2), 0 2px 6px rgba(0,0,0,.08)',
                        padding: 4,
                        zIndex: 100
                      }}
                    >
                      {aiMenuItems.map((item) => {
                        const disabled =
                          item.kind === 'draft'
                            ? draftingReply
                            : item.kind === 'generate'
                              ? false
                              : bodyEmpty
                        return (
                          <button
                            key={item.kind}
                            type="button"
                            role="menuitem"
                            className="ai-menu-item"
                            disabled={disabled}
                            title={
                              item.kind === 'draft' || item.kind === 'generate'
                                ? undefined
                                : rewriteTip
                            }
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setAiMenuOpen(false)
                              if (item.kind === 'draft') {
                                const threadId = compose.threadId
                                if (!threadId) return
                                const instruction = window.prompt(
                                  'Optional steer for the AI draft (e.g. "keep it short", "decline politely"). Leave blank for a neutral reply:',
                                  ''
                                )
                                if (instruction === null) return
                                void draftReply(threadId, instruction)
                                return
                              }
                              runAssist(item.kind)
                            }}
                          >
                            {item.label}
                          </button>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="rt-btn"
                  aria-label="Attach files"
                  title="Attach files"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => fileRef.current?.click()}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M11.5 7.5 7.7 11.3a2 2 0 0 1-2.83-2.83l5-5a3 3 0 0 1 4.24 4.24l-5.3 5.3a4 4 0 1 1-5.66-5.66l4.6-4.6"
                      stroke="currentColor"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </>
            }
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

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            padding: '6px 24px 12px'
          }}
        >
          <button
            type="button"
            className="btn-reset"
            style={{ fontSize: 12, color: 'var(--gray-2)', padding: '4px 6px' }}
            onClick={() => void discardDraft()}
          >
            Discard draft
          </button>
        </div>
      </div>
    </>
  )
}
