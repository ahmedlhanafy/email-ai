/**
 * THE IPC contract. Single source of truth shared by main, preload, and renderer.
 * Channels are added here as each module comes online. No channel is valid unless it appears here.
 */
import type { AccountId, MessageId, ThreadId, LabelId } from '../domain/ids'
import type {
  Account,
  Thread,
  Message,
  Label,
  ProviderFamily,
  WellKnownFolder
} from '../domain/model'
import type { ChangeSet, SyncProgress, SyncStatus } from '../domain/events'
import type { AICapabilities } from '../domain/ai'
import type { SearchResultItem } from '../domain/search'
import type { AskResult } from '../domain/ask'
import type { Digest } from '../domain/digest'
import type { Reminder, Nudge, ReminderKind } from '../domain/reminders'

// Request/response channels (renderer -> main, awaited).
export interface IpcRequestMap {
  'app:ping': { req: { ts: number }; res: { pong: true; ts: number; version: string } }

  // ---- mail (Phase 2) ----
  'mail:listAccounts': { req: Record<string, never>; res: Account[] }

  // ---- account management (Phase 2/8) ----
  // 'accounts:list' is intentionally NOT defined: 'mail:listAccounts' already covers it.
  /** Interactive add: construct provider, signIn(), persist account + tokens, kick off backfill. */
  'accounts:add': { req: { provider: ProviderFamily }; res: Account }
  /** Dispose provider, delete account (+ cascade messages/threads/labels/sync_state), emit changeset. */
  'accounts:remove': { req: { accountId: AccountId }; res: { ok: true } }
  'mail:listThreads': {
    /**
     * `folder` is a well-known folder key (matched against labels.well_known, NOT a display name).
     * Omitted/undefined preserves legacy behavior (all folders mixed).
     */
    req: { accountIds?: AccountId[]; limit?: number; offset?: number; folder?: WellKnownFolder }
    res: Thread[]
  }
  'mail:getThread': { req: { threadId: ThreadId }; res: { thread: Thread; messages: Message[] } }
  'mail:listLabels': { req: Record<string, never>; res: Label[] }
  /** Fetch a single attachment's bytes (base64) by message + attachment id. */
  'mail:getAttachment': {
    req: { messageId: MessageId; attachmentId: string }
    res: { filename: string; mimeType: string; data: string /* base64 */ }
  }

  // ---- sync (Phase 2) ----
  'sync:trigger': { req: Record<string, never>; res: { ok: true } }
  'sync:status': { req: Record<string, never>; res: SyncStatus[] }

  // ---- ai (Phase 3) ----
  'ai:status': { req: Record<string, never>; res: AICapabilities }

  // ---- search (Phase 4) ----
  'search:query': {
    req: { query: string; limit?: number; accountIds?: AccountId[] }
    res: SearchResultItem[]
  }

  // ---- natural-language ask (Phase 5) ----
  'ask:query': { req: { question: string; accountIds?: AccountId[] }; res: AskResult }

  // ---- catch-me-up (Phase 6) ----
  'catchup:get': { req: { accountIds?: AccountId[]; sinceHours?: number }; res: Digest }

  // ---- reminders + nudges (Phase 6) ----
  'reminders:list': { req: Record<string, never>; res: Reminder[] }
  'reminders:create': {
    req: {
      title: string
      dueAt: number
      kind: ReminderKind
      note?: string | null
      messageId?: MessageId | null
      threadId?: ThreadId | null
    }
    res: Reminder
  }
  'reminders:complete': { req: { id: string }; res: { ok: true } }
  'reminders:snooze': { req: { id: string; untilMs: number }; res: { ok: true } }
  'nudges:list': { req: Record<string, never>; res: Nudge[] }
  'nudges:dismiss': { req: { id: string }; res: { ok: true } }

  // ---- write-back (Phase 2/7) ----
  'mail:setFlags': {
    req: { messageId: MessageId; isRead?: boolean; isStarred?: boolean }
    res: { ok: true }
  }
  'mail:assignLabel': { req: { messageId: MessageId; labelId: LabelId }; res: { ok: true } }
  'mail:removeLabel': { req: { messageId: MessageId; labelId: LabelId }; res: { ok: true } }
  /** create a custom user filter (label). */
  'labels:create': { req: { name: string; color?: string | null }; res: Label }
}

// Event channels (main -> renderer, fire-and-forget broadcast).
export interface IpcEventMap {
  'app:ready': { version: string }
  'sync:changeset': ChangeSet
  'sync:progress': SyncProgress
  'sync:status': SyncStatus
  'embedding:progress': { indexed: number; pending: number }
  'labels:assigned': { messageId: MessageId; threadId: ThreadId; label: string; confidence: number }
  'nudge:new': Nudge
  'reminders:changed': Record<string, never>
}

export type IpcChannel = keyof IpcRequestMap
export type IpcEvent = keyof IpcEventMap

export type IpcRequest<C extends IpcChannel> = IpcRequestMap[C]['req']
export type IpcResponse<C extends IpcChannel> = IpcRequestMap[C]['res']
