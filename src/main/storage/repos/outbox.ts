import { ulid } from 'ulid'
import type { DB } from '../db'
import { asAccountId, type AccountId } from '@shared/domain/ids'
import type { SendInput } from '../../providers/types'
import { j, p, type OutboxRow } from './shared'

export type OutboxStatus = 'queued' | 'sending' | 'sent' | 'failed'

export interface OutboxItem {
  id: string
  accountId: AccountId
  draftId: string | null
  payload: SendInput
  status: OutboxStatus
  attempts: number
  lastError: string | null
  nextAttemptAt: number
  createdAt: number
}

/** Durable send queue: survives restart, enables retry with backoff. */
export class OutboxRepo {
  constructor(private db: DB) {}

  /** Enqueue a send. Returns the persisted item id. */
  enqueue(input: {
    accountId: AccountId
    draftId?: string | null
    payload: SendInput
    nextAttemptAt?: number
  }): string {
    const id = ulid()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO outbox (id, account_id, draft_id, payload_json, status, attempts, last_error, next_attempt_at, created_at)
         VALUES (@id, @accountId, @draftId, @payload, 'queued', 0, NULL, @nextAttemptAt, @createdAt)`
      )
      .run({
        id,
        accountId: input.accountId,
        draftId: input.draftId ?? null,
        payload: j(input.payload),
        nextAttemptAt: input.nextAttemptAt ?? now,
        createdAt: now
      })
    return id
  }

  /**
   * Atomically claim the oldest queued item whose next_attempt_at is due, flipping it to 'sending'
   * and bumping attempts. Returns null if nothing is ready. Single-writer makes the select+update safe.
   */
  claimNext(now: number = Date.now()): OutboxItem | null {
    const r = this.db
      .prepare(
        `SELECT * FROM outbox WHERE status = 'queued' AND next_attempt_at <= ?
         ORDER BY next_attempt_at ASC LIMIT 1`
      )
      .get(now) as OutboxRow | undefined
    if (!r) return null
    this.db
      .prepare(`UPDATE outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ?`)
      .run(r.id)
    return this.hydrate({ ...r, status: 'sending', attempts: r.attempts + 1 })
  }

  markSent(id: string): void {
    this.db.prepare(`UPDATE outbox SET status = 'sent', last_error = NULL WHERE id = ?`).run(id)
  }

  /** Mark failed; if nextAttemptAt is given, requeue for retry, else leave terminally failed. */
  markFailed(id: string, error: string, nextAttemptAt?: number): void {
    if (nextAttemptAt !== undefined) {
      this.db
        .prepare(`UPDATE outbox SET status = 'queued', last_error = ?, next_attempt_at = ? WHERE id = ?`)
        .run(error, nextAttemptAt, id)
    } else {
      this.db.prepare(`UPDATE outbox SET status = 'failed', last_error = ? WHERE id = ?`).run(error, id)
    }
  }

  /**
   * Recover rows orphaned by a crash between claimNext() (flip to 'sending') and markSent/markFailed:
   * such rows are stuck in 'sending' and claimNext only sees 'queued', so they'd never retry. Requeue
   * them as due now. Run once at startup before the first drain. Returns the number of rows recovered.
   */
  requeueStuck(now: number = Date.now()): number {
    return this.db
      .prepare(`UPDATE outbox SET status = 'queued', next_attempt_at = ? WHERE status = 'sending'`)
      .run(now).changes
  }

  list(status?: OutboxStatus): OutboxItem[] {
    const rows = (
      status
        ? this.db.prepare(`SELECT * FROM outbox WHERE status = ? ORDER BY created_at`).all(status)
        : this.db.prepare(`SELECT * FROM outbox ORDER BY created_at`).all()
    ) as OutboxRow[]
    return rows.map((r) => this.hydrate(r))
  }

  /**
   * Prune terminal rows so the table can't grow unbounded: delete 'sent' rows older than
   * `sentTtlMs`, and keep only the newest `failedKeep` 'failed' rows (oldest beyond the cap are
   * dropped). Never touches 'queued'/'sending' (in-flight work). Returns the number of rows removed.
   * (There is no sent_at column; created_at is the row's send-time proxy — outbox rows are created at
   * enqueue and reach 'sent' shortly after, so created_at is a safe lower bound for the sent age.)
   */
  pruneTerminal(
    sentTtlMs: number = 24 * 3600_000,
    failedKeep: number = 50,
    now: number = Date.now()
  ): number {
    const sent = this.db
      .prepare(`DELETE FROM outbox WHERE status = 'sent' AND created_at < ?`)
      .run(now - sentTtlMs)
    const failed = this.db
      .prepare(
        `DELETE FROM outbox WHERE status = 'failed' AND id NOT IN (
           SELECT id FROM outbox WHERE status = 'failed' ORDER BY created_at DESC LIMIT ?
         )`
      )
      .run(failedKeep)
    return sent.changes + failed.changes
  }

  private hydrate(r: OutboxRow): OutboxItem {
    return {
      id: r.id,
      accountId: asAccountId(r.account_id),
      draftId: r.draft_id,
      payload: p<SendInput>(r.payload_json, { to: [], subject: '', bodyText: '' }),
      status: r.status as OutboxStatus,
      attempts: r.attempts,
      lastError: r.last_error,
      nextAttemptAt: r.next_attempt_at,
      createdAt: r.created_at
    }
  }
}
