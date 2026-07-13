import type { AccountId, MessageId, ThreadId } from './ids'

// 'auth_error' is a TERMINAL failure distinct from the transient 'error': the account's token is dead
// (revoked/expired/invalid_grant) and only a user re-sign-in fixes it. The renderer surfaces a
// persistent "reconnect" prompt for it rather than treating it as a retryable blip.
export type SyncPhase =
  | 'idle'
  | 'backfill'
  | 'incremental'
  | 'needs_full_resync'
  | 'error'
  | 'auth_error'

export interface ChangeSetItem {
  messageId: MessageId
  threadId: ThreadId
  isNew: boolean
  deleted: boolean
}

/** Emitted after each committed sync batch. Carries canonical ULIDs only. */
export interface ChangeSet {
  accountId: AccountId
  mailboxVersion: number
  items: ChangeSetItem[]
  /**
   * True for incremental (real-time) batches; absent/false for bulk backfill pages. Lets the labeler
   * prioritize freshly-arrived mail over a large startup backlog instead of starving it at the tail
   * of one shared queue.
   */
  live?: boolean
}

export interface SyncProgress {
  accountId: AccountId
  phase: SyncPhase
  done: number
  total: number | null
}

export interface SyncStatus {
  accountId: AccountId
  phase: SyncPhase
  lastSyncedAt: number | null
  messageCount: number
}
