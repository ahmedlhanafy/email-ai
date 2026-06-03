import type { MessageId, ThreadId } from './ids'

export type ReminderKind = 'at' | 'followup'
export type ReminderStatus = 'pending' | 'done' | 'snoozed'

export interface Reminder {
  id: string
  title: string
  note: string | null
  kind: ReminderKind
  /** epoch ms the reminder is due / should fire */
  dueAt: number
  status: ReminderStatus
  /** epoch ms a one-shot reminder fired (raised a nudge); null while still pending. Once set the reminder leaves the due set. */
  firedAt: number | null
  messageId: MessageId | null
  threadId: ThreadId | null
  createdAt: number
}

export type NudgeKind =
  | 'reminder_due'
  | 'awaiting_reply_stale'
  | 'unanswered_important'
  | 'action_needed'
  | 'snooze_returned'

export interface Nudge {
  id: string
  kind: NudgeKind
  title: string
  detail: string
  messageId: MessageId | null
  threadId: ThreadId | null
  createdAt: number
  dismissed: boolean
}
