import type { DB } from '../db'
import { asAccountId, type AccountId } from '@shared/domain/ids'
import type { SyncStateRow } from './shared'

export interface SyncStateDTO {
  accountId: AccountId
  cursor: string | null
  phase: string
  pageToken: string | null
  lastSyncedAt: number | null
  mailboxVersion: number
}

export class SyncStateRepo {
  constructor(private db: DB) {}

  get(accountId: AccountId): SyncStateDTO | null {
    const r = this.db.prepare(`SELECT * FROM sync_state WHERE account_id = ?`).get(accountId) as
      | SyncStateRow
      | undefined
    return r
      ? {
          accountId: asAccountId(r.account_id),
          cursor: r.cursor,
          phase: r.phase,
          pageToken: r.page_token,
          lastSyncedAt: r.last_synced_at,
          mailboxVersion: r.mailbox_version
        }
      : null
  }

  save(
    accountId: AccountId,
    patch: { cursor?: string | null; phase?: string; pageToken?: string | null; bumpVersion?: boolean }
  ): number {
    const cur = this.get(accountId)
    const mailboxVersion = (cur?.mailboxVersion ?? 0) + (patch.bumpVersion ? 1 : 0)
    this.db
      .prepare(
        `INSERT INTO sync_state (account_id, cursor, phase, page_token, last_synced_at, mailbox_version)
         VALUES (@accountId, @cursor, @phase, @pageToken, @lastSyncedAt, @mailboxVersion)
         ON CONFLICT(account_id) DO UPDATE SET
           cursor=@cursor, phase=@phase, page_token=@pageToken, last_synced_at=@lastSyncedAt, mailbox_version=@mailboxVersion`
      )
      .run({
        accountId,
        cursor: patch.cursor !== undefined ? patch.cursor : (cur?.cursor ?? null),
        phase: patch.phase ?? cur?.phase ?? 'idle',
        pageToken: patch.pageToken !== undefined ? patch.pageToken : (cur?.pageToken ?? null),
        lastSyncedAt: Date.now(),
        mailboxVersion
      })
    return mailboxVersion
  }
}
