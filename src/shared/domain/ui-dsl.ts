// src/shared/domain/ui-dsl.ts — first-class, streamable UI DSL contract.
// Emitted by agents (via a `present` tool) AND by harness code. Renderer-agnostic data.
import type { MessageId, ThreadId } from './ids'

/**
 * What a UI control does when activated. `unsubscribe` is reserved for a future sub-agent and
 * is a no-op in dispatch for now.
 */
export type UiActionKind = 'open' | 'archive' | 'snooze' | 'reply' | 'unsubscribe' | 'tool'

/** A single interactive action attached to a card, button row, or checklist bulk control. */
export interface UiAction {
  kind: UiActionKind
  label: string
  threadId?: ThreadId
  messageId?: MessageId
  untilMs?: number
  body?: string
  sender?: string
  tool?: string
  args?: Record<string, unknown>
}

/** One selectable row in a checklist. */
export interface ChecklistItem {
  id: string
  primary: string
  secondary?: string
  meta?: string
  threadId?: ThreadId
  messageId?: MessageId
  defaultSelected?: boolean
}

/** A renderable block of agent/harness output. */
export type UiBlock =
  | { type: 'section'; title: string; children: UiBlock[] }
  | { type: 'markdown'; text: string }
  | { type: 'stat'; label: string; value: string }
  | {
      type: 'email_card'
      threadId: ThreadId
      messageId?: MessageId
      subject: string
      from: string
      date: number
      snippet?: string
      actions?: UiAction[]
    }
  | { type: 'checklist'; title?: string; items: ChecklistItem[]; bulkActions: UiAction[] }
  | { type: 'button_row'; actions: UiAction[] }
