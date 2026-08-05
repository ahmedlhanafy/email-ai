import { useEffect, useRef } from 'react'
import { sanitizeComposeHtml } from './richText'

interface RichTextEditorProps {
  /** Current HTML value (controlled). Empty string renders the placeholder. */
  value: string
  /** Emits sanitized HTML whenever the user edits. */
  onChange: (html: string) => void
  placeholder?: string
  /** Prevent edits while an external AI result is streaming, while still rendering each update. */
  readOnly?: boolean
  /** Extra controls rendered on the right side of the toolbar (e.g. AI menu, attach). */
  rightSlot?: React.ReactNode
}

type Cmd =
  | { kind: 'cmd'; command: string; label: string; glyph: string; active?: string }
  | { kind: 'link'; label: string; glyph: string }
  | { kind: 'unlink'; label: string; glyph: string }
  | { kind: 'clear'; label: string; glyph: string }

const TOOLBAR: Cmd[] = [
  { kind: 'cmd', command: 'bold', active: 'bold', label: 'Bold', glyph: 'B' },
  { kind: 'cmd', command: 'italic', active: 'italic', label: 'Italic', glyph: 'I' },
  { kind: 'cmd', command: 'underline', active: 'underline', label: 'Underline', glyph: 'U' },
  { kind: 'cmd', command: 'insertUnorderedList', active: 'insertUnorderedList', label: 'Bulleted list', glyph: '•' },
  { kind: 'cmd', command: 'insertOrderedList', active: 'insertOrderedList', label: 'Numbered list', glyph: '1.' },
  { kind: 'link', label: 'Insert link', glyph: 'Link' },
  { kind: 'unlink', label: 'Remove link', glyph: 'Unlink' },
  { kind: 'clear', label: 'Remove formatting', glyph: 'Clear' }
]

const toolbarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  flexWrap: 'wrap',
  padding: '8px 0 6px',
  borderBottom: '1px solid var(--line-soft)'
}

const editorStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 220,
  outline: 'none',
  background: 'transparent',
  fontFamily: 'var(--serif)',
  fontSize: 15,
  lineHeight: 1.55,
  color: 'var(--ink-2)',
  padding: '16px 0',
  overflowWrap: 'break-word'
}

/**
 * Lightweight WYSIWYG compose surface: a contentEditable div driven by document.execCommand with a
 * small toolbar (bold/italic/underline, bulleted/numbered list, link, remove formatting). Emits
 * sanitized HTML via onChange. The editor is controlled: ordinary external value changes avoid
 * disrupting a focused caret, while read-only AI streams continue re-seeding the visible DOM.
 */
export function RichTextEditor({
  value,
  onChange,
  placeholder,
  readOnly = false,
  rightSlot
}: RichTextEditorProps): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)

  // Seed/refresh the editor DOM from `value` when it diverges. Normal controlled updates avoid
  // disturbing an active caret; AI streaming marks the editor read-only, so its external updates
  // must continue painting even though Reply mode initially focused this element.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (document.activeElement === el && !readOnly) return
    if (el.innerHTML !== value) el.innerHTML = value
  }, [readOnly, value])

  const emit = (): void => {
    const el = ref.current
    if (!el) return
    onChange(sanitizeComposeHtml(el.innerHTML))
  }

  const exec = (command: string, arg?: string): void => {
    ref.current?.focus()
    document.execCommand(command, false, arg)
    emit()
  }

  const onClick = (cmd: Cmd): void => {
    if (cmd.kind === 'cmd') {
      exec(cmd.command)
      return
    }
    if (cmd.kind === 'link') {
      const url = window.prompt('Link URL:', 'https://')
      if (url && url.trim()) exec('createLink', url.trim())
      return
    }
    if (cmd.kind === 'unlink') {
      exec('unlink')
      return
    }
    // clear: drop inline formatting and any link on the current selection/block.
    ref.current?.focus()
    document.execCommand('removeFormat', false)
    document.execCommand('unlink', false)
    emit()
  }

  const isActive = (cmd: Cmd): boolean => {
    if (cmd.kind !== 'cmd' || !cmd.active) return false
    try {
      return document.queryCommandState(cmd.active)
    } catch {
      return false
    }
  }

  return (
    <div>
      <div role="toolbar" aria-label="Text formatting" aria-controls="compose-editor" style={toolbarStyle}>
        {TOOLBAR.map((cmd) => (
          <button
            key={cmd.label}
            type="button"
            className="rt-btn"
            aria-label={cmd.label}
            title={cmd.label}
            disabled={readOnly}
            aria-pressed={cmd.kind === 'cmd' && cmd.active ? isActive(cmd) : undefined}
            // Keep focus/selection in the editor when pressing a toolbar button.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onClick(cmd)}
          >
            <span aria-hidden="true">{cmd.glyph}</span>
          </button>
        ))}
        {rightSlot ? (
          <>
            <span style={{ flex: 1 }} />
            {rightSlot}
          </>
        ) : null}
      </div>
      <div
        id="compose-editor"
        ref={ref}
        className="rt-editor"
        contentEditable={!readOnly}
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-readonly={readOnly}
        aria-label="Message body"
        data-placeholder={placeholder ?? 'Write your message…'}
        style={editorStyle}
        onInput={emit}
        onBlur={emit}
      />
    </div>
  )
}
