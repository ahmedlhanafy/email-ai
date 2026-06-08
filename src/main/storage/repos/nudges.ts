import { ulid } from 'ulid'
import type { DB } from '../db'
import type { Nudge, NudgeKind } from '@shared/domain/reminders'
import type { MessageId, ThreadId } from '@shared/domain/ids'
import { mapNudge, type NudgeRow } from './shared'

export class NudgesRepo {
  constructor(private db: DB) {}

  /**
   * Insert a nudge, deduped by dedupeKey so the same live condition doesn't nag repeatedly. The
   * existence check is SCOPED to ACTIVE (non-dismissed) rows: once a nudge is dismissed it no longer
   * blocks re-raising the same key on a NEW triggering event (fixes the permanent-dedupe bug).
   */
  upsert(input: {
    kind: NudgeKind
    title: string
    detail: string
    dedupeKey: string
    messageId?: MessageId | null
    threadId?: ThreadId | null
  }): Nudge | null {
    const existing = this.db
      .prepare(`SELECT id FROM nudges WHERE dedupe_key = ? AND dismissed = 0`)
      .get(input.dedupeKey) as { id: string } | undefined
    if (existing) return null

    const n: Nudge = {
      id: ulid(),
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      messageId: input.messageId ?? null,
      threadId: input.threadId ?? null,
      createdAt: Date.now(),
      dismissed: false
    }
    this.db
      .prepare(
        `INSERT INTO nudges (id, kind, title, detail, message_id, thread_id, created_at, dismissed, dedupe_key)
         VALUES (@id, @kind, @title, @detail, @messageId, @threadId, @createdAt, 0, @dedupeKey)`
      )
      .run({ ...n, dedupeKey: input.dedupeKey })
    return n
  }

  listActive(): Nudge[] {
    const rows = this.db
      .prepare(`SELECT * FROM nudges WHERE dismissed = 0 ORDER BY created_at DESC`)
      .all() as NudgeRow[]
    return rows.map(mapNudge)
  }

  dismiss(id: string): void {
    this.db.prepare(`UPDATE nudges SET dismissed = 1 WHERE id = ?`).run(id)
  }
}
