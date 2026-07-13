import type {
  Reminder,
  ReminderKind,
  ReminderStatus,
  Nudge,
  NudgeKind
} from '@shared/domain/reminders'
import { asMessageId, asThreadId } from '@shared/domain/ids'
import type { WellKnown } from '@shared/domain/model'

/** Title-case a provider folder name for display, e.g. 'inbox' -> 'Inbox', 'sent items' -> 'Sent Items'. */
export function titleCase(s: string): string {
  return s
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

/** Map a provider folder name to a canonical well-known bucket, else null. */
export function wellKnownOf(folder: string): WellKnown | null {
  const map: Record<string, WellKnown> = {
    inbox: 'inbox',
    sent: 'sent',
    drafts: 'drafts',
    archive: 'archive',
    trash: 'trash',
    spam: 'spam'
  }
  return map[folder.trim().toLowerCase()] ?? null
}

export const j = (v: unknown): string => JSON.stringify(v)
export const p = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

export function mapReminder(r: ReminderRow): Reminder {
  return {
    id: r.id,
    title: r.title,
    note: r.note,
    kind: r.kind as ReminderKind,
    dueAt: r.due_at,
    status: r.status as ReminderStatus,
    firedAt: r.fired_at,
    messageId: r.message_id ? asMessageId(r.message_id) : null,
    threadId: r.thread_id ? asThreadId(r.thread_id) : null,
    createdAt: r.created_at
  }
}

export function mapNudge(r: NudgeRow): Nudge {
  return {
    id: r.id,
    kind: r.kind as NudgeKind,
    title: r.title,
    detail: r.detail,
    messageId: r.message_id ? asMessageId(r.message_id) : null,
    threadId: r.thread_id ? asThreadId(r.thread_id) : null,
    createdAt: r.created_at,
    dismissed: !!r.dismissed
  }
}

/** FTS5 MATCH is picky about punctuation; turn a free-text query into a safe OR-of-prefixes. */
export function sanitizeFtsQuery(q: string): string {
  const terms = q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1)
  if (terms.length === 0) return ''
  return terms.map((t) => `${t}*`).join(' OR ')
}

// ---- raw row shapes (snake_case) ----
export interface AccountRow {
  id: string
  kind: string
  family: string
  email: string
  display_name: string
  aliases: string
  signature: string | null
  created_at: number
  demo_persona: string | null
}
export interface ThreadRow {
  id: string
  account_id: string
  provider_thread_id: string
  subject: string
  participants: string
  last_date: number
  message_count: number
  unread_count: number
  snippet: string
  snooze_until: number | null
}
export interface MessageRow {
  id: string
  account_id: string
  thread_id: string
  provider_id: string
  internet_message_id: string | null
  from_json: string
  to_json: string
  cc_json: string
  subject: string
  snippet: string
  body_text: string
  body_html: string | null
  date: number
  is_read: number
  is_starred: number
  folder: string
  attachments_json: string
  has_embedding: number
  unsubscribe_json: string | null
}
export interface LabelRow {
  id: string
  account_id: string | null
  name: string
  kind: string
  color: string | null
  well_known: string | null
  description: string | null
  sort_order: number
  builtin: number
}
export interface SyncStateRow {
  account_id: string
  cursor: string | null
  phase: string
  page_token: string | null
  last_synced_at: number | null
  mailbox_version: number
}
export interface ReminderRow {
  id: string
  title: string
  note: string | null
  kind: string
  due_at: number
  status: string
  fired_at: number | null
  message_id: string | null
  thread_id: string | null
  created_at: number
}
export interface NudgeRow {
  id: string
  kind: string
  title: string
  detail: string
  message_id: string | null
  thread_id: string | null
  created_at: number
  dismissed: number
}
export interface DraftRow {
  id: string
  account_id: string
  provider_draft_id: string | null
  mode: string
  thread_id: string | null
  in_reply_to_message_id: string | null
  to_json: string
  cc_json: string
  bcc_json: string
  subject: string
  body_text: string
  body_html: string | null
  attachments_json: string
  updated_at: number
  created_at: number
}
export interface OutboxRow {
  id: string
  account_id: string
  draft_id: string | null
  payload_json: string
  status: string
  attempts: number
  last_error: string | null
  next_attempt_at: number
  created_at: number
}
export interface SessionRow {
  id: string
  title: string
  group_id: string | null
  goal: string
  created_at: number
  updated_at: number
  transcript: string
  /** Model-facing conversation history (ToolChatMessage[] as JSON); re-seeded into follow-up runs. */
  history: string
}
export interface SessionGroupRow {
  id: string
  name: string
  sort_order: number
  created_at: number
}
