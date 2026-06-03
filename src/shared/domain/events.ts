import type { AccountId, MessageId, ThreadId } from './ids'

export type SyncPhase = 'idle' | 'backfill' | 'incremental' | 'needs_full_resync' | 'error'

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
