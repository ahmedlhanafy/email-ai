// src/shared/domain/ui-dsl.ts — first-class, streamable UI DSL contract.
// Emitted by agents (via a `present` tool) AND by harness code. Renderer-agnostic data.
import type { MessageId, ThreadId } from './ids'

/**
 * What a UI control does when activated. `unsubscribe` runs a batch opt-out for the referenced
 * message(s) (RFC 8058 one-click is auto-submitted in main; link/mailto opt-outs are opened to finish).
 *  - `link` opens an external http(s) `url` lifted from the referenced message body (anti-phishing:
 *    the url MUST appear in that message, exactly like a thread/message id must resolve).
 *  - `calendar` opens the .ics calendar invite carried by `messageId` + `args.attachmentId`.
 */
export type UiActionKind = 'open' | 'archive' | 'snooze' | 'reply' | 'unsubscribe' | 'tool' | 'link' | 'calendar'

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
  /** for kind:'link' — an external http(s) url that MUST appear in the referenced message body */
  url?: string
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

/** One card in a swipeable stack — a single thread the user acts on or dismisses, then advances. */
export interface SwipeCard {
  id: string
  threadId: ThreadId
  messageId?: MessageId
  subject: string
  from: string
  date: number
  snippet?: string
  /** Per-card actions; when omitted the renderer shows the default Open/Reply/Archive/Snooze row. */
  actions?: UiAction[]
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
  | { type: 'swipeable_cards'; title?: string; cards: SwipeCard[] }
  | { type: 'button_row'; actions: UiAction[] }
