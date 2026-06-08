import type { DB } from '../db'

/** Durable backing for the EchoReconciler so own-write suppression survives restart. */
export class PendingWritesRepo {
  constructor(private db: DB) {}

  add(fingerprint: string, createdAt: number = Date.now()): void {
    this.db
      .prepare(
        `INSERT INTO pending_local_writes (fingerprint, created_at) VALUES (?, ?)
         ON CONFLICT(fingerprint) DO UPDATE SET created_at=excluded.created_at`
      )
      .run(fingerprint, createdAt)
  }

  has(fingerprint: string): boolean {
    return (
      this.db.prepare(`SELECT 1 FROM pending_local_writes WHERE fingerprint = ?`).get(fingerprint) !==
      undefined
    )
  }

  delete(fingerprint: string): void {
    this.db.prepare(`DELETE FROM pending_local_writes WHERE fingerprint = ?`).run(fingerprint)
  }

  /** Evict entries older than the given epoch-ms cutoff (TTL sweep). */
  sweepOlderThan(cutoff: number): void {
    this.db.prepare(`DELETE FROM pending_local_writes WHERE created_at < ?`).run(cutoff)
  }
}
