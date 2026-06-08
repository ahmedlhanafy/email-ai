import { ulid } from 'ulid'
import type { DB } from '../db'
import type {
  Reminder,
  ReminderKind,
  ReminderStatus
} from '@shared/domain/reminders'
import type { MessageId, ThreadId } from '@shared/domain/ids'
import { mapReminder, type ReminderRow } from './shared'

export interface CreateReminderInput {
  title: string
  note?: string | null
  kind: ReminderKind
  dueAt: number
  messageId?: MessageId | null
  threadId?: ThreadId | null
}

export class RemindersRepo {
  constructor(private db: DB) {}

  create(input: CreateReminderInput): Reminder {
    const r: Reminder = {
      id: ulid(),
      title: input.title,
      note: input.note ?? null,
      kind: input.kind,
      dueAt: input.dueAt,
      status: 'pending',
      firedAt: null,
      messageId: input.messageId ?? null,
      threadId: input.threadId ?? null,
      createdAt: Date.now()
    }
    this.db
      .prepare(
        `INSERT INTO reminders (id, title, note, kind, due_at, status, fired_at, message_id, thread_id, created_at)
         VALUES (@id, @title, @note, @kind, @dueAt, @status, @firedAt, @messageId, @threadId, @createdAt)`
      )
      .run(r)
    return r
  }

  list(status?: ReminderStatus): Reminder[] {
    const rows = (
      status
        ? this.db.prepare(`SELECT * FROM reminders WHERE status = ? ORDER BY due_at`).all(status)
        : this.db.prepare(`SELECT * FROM reminders ORDER BY due_at`).all()
    ) as ReminderRow[]
    return rows.map(mapReminder)
  }

  /**
   * Reminders that should fire on this sweep: pending, due, and not already fired. A fired one-shot
   * reminder has fired_at set so it leaves the due set and never re-fires (fixes the re-fire bug).
   */
  listDue(now: number): Reminder[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM reminders
         WHERE status = 'pending' AND fired_at IS NULL AND due_at <= ?
         ORDER BY due_at`
      )
      .all(now) as ReminderRow[]
    return rows.map(mapReminder)
  }

  /** Stamp a reminder as fired so it drops out of the due set. Idempotent. */
  markFired(id: string, firedAt: number = Date.now()): void {
    this.db.prepare(`UPDATE reminders SET fired_at = ? WHERE id = ?`).run(firedAt, id)
  }

  setStatus(id: string, status: ReminderStatus): void {
    this.db.prepare(`UPDATE reminders SET status = ? WHERE id = ?`).run(status, id)
  }

  /** Re-arm a reminder for a new due time: clears fired_at so it can fire again at untilMs. */
  snooze(id: string, untilMs: number): void {
    this.db
      .prepare(`UPDATE reminders SET due_at = ?, status = 'pending', fired_at = NULL WHERE id = ?`)
      .run(untilMs, id)
  }
}
