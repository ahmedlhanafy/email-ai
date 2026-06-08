import type { DB } from '../db'
import type { MessageId, ThreadId } from '@shared/domain/ids'

export class BriefDismissalsRepo {
  constructor(private db: DB) {}

  /**
   * Record (or refresh) a dismissal for a thread, anchored to the brief item's message_id (the
   * thread's last message id). Upsert on thread_id so re-dismissing after a resurface just re-anchors
   * to the newer message; the anchor is what lets a later message un-suppress the thread.
   */
  dismiss(threadId: ThreadId, messageId: MessageId): void {
    this.db
      .prepare(
        `INSERT INTO brief_dismissals (thread_id, message_id, dismissed_at) VALUES (?, ?, ?)
         ON CONFLICT(thread_id) DO UPDATE SET message_id = excluded.message_id, dismissed_at = excluded.dismissed_at`
      )
      .run(threadId, messageId, Date.now())
  }

  undismiss(threadId: ThreadId): void {
    this.db.prepare(`DELETE FROM brief_dismissals WHERE thread_id = ?`).run(threadId)
  }

  /**
   * All active dismissals as `${threadId}:${messageId}` keys. BriefService suppresses a candidate only
   * when this set still contains the thread paired with its CURRENT last message id — a newer message
   * changes that id, the key misses, and the thread resurfaces (the stale-anchor rule).
   */
  dismissedKeys(): Set<string> {
    const rows = this.db.prepare(`SELECT thread_id, message_id FROM brief_dismissals;`).all() as Array<{
      thread_id: string
      message_id: string
    }>
    return new Set(rows.map((r) => `${r.thread_id}:${r.message_id}`))
  }
}
