import type { DB } from '../db'
import {
  newThreadId,
  asAccountId,
  asMessageId,
  asThreadId,
  asLabelId,
  asProviderMessageId,
  type AccountId,
  type MessageId,
  type ThreadId,
  type ProviderMessageId,
  type ProviderThreadId
} from '@shared/domain/ids'
import {
  type EmailAddress,
  type LabelSource,
  type MessageLabel,
  type Thread,
  type WellKnownFolder
} from '@shared/domain/model'
import { titleCase, j, p, type MessageRow, type ThreadRow } from './shared'
import { LabelsRepo } from './labels'

/**
 * One affected message produced by a thread-granular mutator: its canonical id plus the owning
 * account and provider-native id the handler needs to drive provider write-back + echo suppression.
 */
export interface AffectedMessage {
  messageId: MessageId
  accountId: AccountId
  providerId: ProviderMessageId
}

export type ThreadWriteResult = AffectedMessage[]

export class ThreadsRepo {
  constructor(
    private db: DB,
    private labels: LabelsRepo
  ) {}

  ensureThread(
    accountId: AccountId,
    providerThreadId: ProviderThreadId,
    seed: { subject: string; date: number; snippet: string }
  ): ThreadId {
    const existing = this.db
      .prepare(`SELECT id FROM threads WHERE account_id = ? AND provider_thread_id = ?`)
      .get(accountId, providerThreadId) as { id: string } | undefined
    if (existing) return asThreadId(existing.id)

    const id = newThreadId()
    this.db
      .prepare(
        `INSERT INTO threads (id, account_id, provider_thread_id, subject, participants, last_date, message_count, unread_count, snippet)
         VALUES (?, ?, ?, ?, '[]', ?, 0, 0, ?)`
      )
      .run(id, accountId, providerThreadId, seed.subject, seed.date, seed.snippet)
    return id
  }

  recompute(threadId: ThreadId): void {
    const msgs = this.db
      .prepare(
        `SELECT from_json, to_json, subject, snippet, date, is_read FROM messages WHERE thread_id = ? ORDER BY date`
      )
      .all(threadId) as Array<Pick<MessageRow, 'from_json' | 'to_json' | 'subject' | 'snippet' | 'date' | 'is_read'>>
    if (msgs.length === 0) return

    const last = msgs[msgs.length - 1]
    const participants = new Map<string, EmailAddress>()
    let unread = 0
    for (const m of msgs) {
      const from = p<EmailAddress>(m.from_json, { email: '' })
      if (from.email) participants.set(from.email.toLowerCase(), from)
      for (const t of p<EmailAddress[]>(m.to_json, [])) {
        if (t.email) participants.set(t.email.toLowerCase(), t)
      }
      if (!m.is_read) unread++
    }
    this.db
      .prepare(
        `UPDATE threads SET subject=?, participants=?, last_date=?, message_count=?, unread_count=?, snippet=? WHERE id=?`
      )
      .run(last.subject, j([...participants.values()]), last.date, msgs.length, unread, last.snippet, threadId)
  }

  /**
   * Resolve every canonical message in a thread together with its owning account and provider-native
   * id. Triage handlers need these to fan a single thread-level intent out to per-message provider
   * write-backs + echo fingerprints.
   */
  private affectedMessages(threadId: ThreadId): ThreadWriteResult {
    const rows = this.db
      .prepare(`SELECT id, account_id, provider_id FROM messages WHERE thread_id = ?`)
      .all(threadId) as Array<{ id: string; account_id: string; provider_id: string }>
    return rows.map((r) => ({
      messageId: asMessageId(r.id),
      accountId: asAccountId(r.account_id),
      providerId: asProviderMessageId(r.provider_id)
    }))
  }

  /**
   * Move every message in the thread into a well-known folder: rewrite messages.folder and reconcile
   * the provider-sourced folder labels (drop any existing well-known folder label, attach the new
   * one) so listThreads' folder scoping stays correct. Returns the affected canonical messageIds +
   * their providerIds so the handler can issue the matching provider write-back + echo fingerprint.
   */
  setThreadFolder(threadId: ThreadId, folder: WellKnownFolder): ThreadWriteResult {
    const affected = this.affectedMessages(threadId)
    if (affected.length === 0) return affected
    const targetLabelId = this.labels.ensureLabel({
      accountId: affected[0].accountId,
      name: titleCase(folder),
      kind: 'folder',
      wellKnown: folder
    })
    for (const m of affected) {
      this.db.prepare(`UPDATE messages SET folder = ? WHERE id = ?`).run(folder, m.messageId)
      // Drop any provider-sourced well-known FOLDER labels currently on the message (cross-cutting
      // markers like starred/important are NOT folders and are left untouched), then attach the target.
      this.db
        .prepare(
          `DELETE FROM message_labels
           WHERE message_id = ? AND source = 'provider' AND label_id IN (
             SELECT id FROM labels WHERE kind = 'folder' AND well_known IS NOT NULL
           )`
        )
        .run(m.messageId)
      this.labels.assign(m.messageId, targetLabelId, 'provider')
    }
    this.recompute(threadId)
    return affected
  }

  /** Mark every message in the thread read/unread. Returns affected ids for provider write-back + echo. */
  markThreadRead(threadId: ThreadId, isRead: boolean): ThreadWriteResult {
    const affected = this.affectedMessages(threadId)
    this.db.prepare(`UPDATE messages SET is_read = ? WHERE thread_id = ?`).run(isRead ? 1 : 0, threadId)
    this.recompute(threadId)
    return affected
  }

  /** Star/unstar every message in the thread. Returns affected ids for provider write-back + echo. */
  starThread(threadId: ThreadId, isStarred: boolean): ThreadWriteResult {
    const affected = this.affectedMessages(threadId)
    this.db
      .prepare(`UPDATE messages SET is_starred = ? WHERE thread_id = ?`)
      .run(isStarred ? 1 : 0, threadId)
    this.recompute(threadId)
    return affected
  }

  get(threadId: ThreadId): Thread | null {
    const r = this.db.prepare(`SELECT * FROM threads WHERE id = ?`).get(threadId) as ThreadRow | undefined
    return r ? this.map(r) : null
  }

  /** Resolve the provider-native thread id for a canonical thread (for reply threading on send). */
  providerThreadId(threadId: ThreadId): ProviderThreadId | null {
    const r = this.db
      .prepare(`SELECT provider_thread_id FROM threads WHERE id = ?`)
      .get(threadId) as { provider_thread_id: string } | undefined
    return r ? (r.provider_thread_id as ProviderThreadId) : null
  }

  list(opts: {
    accountIds?: AccountId[]
    limit?: number
    offset?: number
    folder?: WellKnownFolder
    /** when true, return ONLY currently-snoozed threads (the Snoozed view); folder is ignored. */
    snoozed?: boolean
  }): Thread[] {
    const limit = opts.limit ?? 100
    const offset = opts.offset ?? 0
    const now = Date.now()
    const conds: string[] = []
    const params: unknown[] = []
    if (opts.accountIds && opts.accountIds.length > 0) {
      conds.push(`t.account_id IN (${opts.accountIds.map(() => '?').join(',')})`)
      params.push(...opts.accountIds)
    }
    if (opts.snoozed) {
      // Snoozed view: only threads whose snooze window is still in the future.
      conds.push(`t.snooze_until IS NOT NULL AND t.snooze_until > ?`)
      params.push(now)
    } else {
      // Every non-snoozed listing (inbox included) excludes currently-snoozed threads. A thread
      // is snoozed iff snooze_until > now; expired snoozes fall through and reappear normally.
      conds.push(`(t.snooze_until IS NULL OR t.snooze_until <= ?)`)
      params.push(now)
      if (opts.folder) {
        // A thread is in `folder` iff any of its messages carries the corresponding
        // well-known folder label. Key off labels.well_known (identity), never the display name.
        conds.push(`EXISTS (
          SELECT 1 FROM messages m
          JOIN message_labels ml ON ml.message_id = m.id
          JOIN labels l ON l.id = ml.label_id
          WHERE m.thread_id = t.id AND l.well_known = ?
        )`)
        params.push(opts.folder)
      }
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT t.* FROM threads t ${where} ORDER BY t.last_date DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as ThreadRow[]
    const threads = rows.map((r) => this.map(r))
    for (const t of threads) t.labels = this.labelsForThread(t.id)
    return threads
  }

  /**
   * Total unread message count across all accounts' Inbox folders, excluding currently-snoozed
   * threads (mirrors the inbox listing semantics). Drives the dock/taskbar unread badge. Optionally
   * scope to specific accounts.
   */
  inboxUnreadTotal(accountIds?: AccountId[]): number {
    const now = Date.now()
    const conds: string[] = [`(t.snooze_until IS NULL OR t.snooze_until <= ?)`]
    const params: unknown[] = [now]
    if (accountIds && accountIds.length > 0) {
      conds.push(`t.account_id IN (${accountIds.map(() => '?').join(',')})`)
      params.push(...accountIds)
    }
    // A thread is in the Inbox iff any of its messages carries the inbox well-known folder label.
    conds.push(`EXISTS (
      SELECT 1 FROM messages m
      JOIN message_labels ml ON ml.message_id = m.id
      JOIN labels l ON l.id = ml.label_id
      WHERE m.thread_id = t.id AND l.well_known = 'inbox'
    )`)
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(t.unread_count), 0) AS n FROM threads t WHERE ${conds.join(' AND ')}`)
      .get(...params) as { n: number }
    return row.n
  }

  /** Snooze a thread until `untilMs` (epoch ms). It disappears from non-snoozed listings until then. */
  snooze(threadId: ThreadId, untilMs: number): void {
    this.db.prepare(`UPDATE threads SET snooze_until = ? WHERE id = ?`).run(untilMs, threadId)
  }

  /** Clear a thread's snooze immediately (e.g. user un-snoozes from the Snoozed view). */
  unsnooze(threadId: ThreadId): void {
    this.db.prepare(`UPDATE threads SET snooze_until = NULL WHERE id = ?`).run(threadId)
  }

  /**
   * Thread ids whose snooze window has passed (snooze_until <= now). The heartbeat/scheduler sweep
   * uses this to surface re-emerged threads (e.g. raise a nudge) and may then unsnooze them.
   */
  listDueSnoozed(now: number): ThreadId[] {
    const rows = this.db
      .prepare(`SELECT id FROM threads WHERE snooze_until IS NOT NULL AND snooze_until <= ?`)
      .all(now) as Array<{ id: string }>
    return rows.map((r) => asThreadId(r.id))
  }

  private labelsForThread(threadId: ThreadId): MessageLabel[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT l.id, l.name, l.color, ml.source, ml.confidence
         FROM message_labels ml
         JOIN labels l ON l.id = ml.label_id
         JOIN messages m ON m.id = ml.message_id
         WHERE m.thread_id = ?`
      )
      .all(threadId) as Array<{ id: string; name: string; color: string | null; source: string; confidence: number | null }>
    return rows.map((r) => ({
      labelId: asLabelId(r.id),
      name: r.name,
      color: r.color,
      source: r.source as LabelSource,
      confidence: r.confidence
    }))
  }

  private map(r: ThreadRow): Thread {
    return {
      id: asThreadId(r.id),
      accountId: asAccountId(r.account_id),
      subject: r.subject,
      participants: p<EmailAddress[]>(r.participants, []),
      lastDate: r.last_date,
      messageCount: r.message_count,
      unreadCount: r.unread_count,
      snippet: r.snippet,
      labels: [],
      snoozeUntil: r.snooze_until
    }
  }
}
