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
  Draft,
  DraftMode,
  EmailAddress,
  ProviderFamily,
  WellKnownFolder
} from '../domain/model'
import type { ChangeSet, SyncProgress, SyncStatus } from '../domain/events'
import type { AICapabilities } from '../domain/ai'
import type { SearchResponse } from '../domain/search'
import type { AskResult, Citation } from '../domain/ask'
import type { Digest } from '../domain/digest'
import type { Reminder, Nudge, ReminderKind } from '../domain/reminders'
import type { SettingsView, SettingsPatch } from '../domain/settings'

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
     * `snoozed:true` returns the Snoozed view (only currently-snoozed threads; `folder` is ignored).
     */
    req: {
      accountIds?: AccountId[]
      limit?: number
      offset?: number
      folder?: WellKnownFolder
      snoozed?: boolean
    }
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
  /**
   * BYOK: store (or clear) a cloud provider's API key in the SecretStore. WRITE-ONLY — the key is
   * never read back to the renderer (only the `hasKey` boolean in 'ai:status' reflects that one is
   * set). Pass an empty string to delete the stored key. The chat backend is rebuilt in place +
   * re-probed; the refreshed AICapabilities are returned so the UI can settle without a second call.
   */
  'ai:setKey': {
    req: { provider: 'anthropic' | 'openai'; key: string }
    res: AICapabilities
  }
  /**
   * BYOK: switch the active chat provider (+ model for cloud). Persists chatProvider/chatModel to
   * config, rebuilds the chat backend in place, re-probes availability, and returns the refreshed
   * AICapabilities (active provider falls back to Ollama when the cloud key is missing/unhealthy).
   */
  'ai:setProvider': {
    req: { provider: import('../domain/ai').ChatProvider; model?: string }
    res: AICapabilities
  }

  // ---- search (Phase 4 / WS7) ----
  /**
   * Hybrid search with operator support. `query` is a raw string the main-process parser splits into
   * structured filters (from:/to:/subject:/label:/in:/folder:/is:unread/is:starred/has:attachment/
   * before:/after:/ "quoted phrases") + a free-text remainder. Structured filters constrain the
   * candidate set (SQL); the free text drives FTS5 + sqlite-vec ranking (RRF). A pure-filter query
   * (no free text) returns results ranked by date. `offset` paginates the structured-candidate space.
   * Response carries the ranked page, the total match count, and the parsed filters/text for the UI.
   */
  'search:query': {
    req: { query: string; limit?: number; offset?: number; accountIds?: AccountId[] }
    res: SearchResponse
  }

  // ---- natural-language ask (Phase 5) ----
  'ask:query': { req: { question: string; accountIds?: AccountId[] }; res: AskResult }
  /**
   * Streaming variant of 'ask:query'. Returns a `runId` immediately; the grounded answer then streams
   * as 'ask:chunk' { runId, delta } events and terminates with a single 'ask:done' { runId, ... }.
   * Citations are grounded against the retrieved set: every cited source corresponds to an in-range
   * [n] marker the answer actually emitted, mapped to a real retrieved message (dropped/hallucinated
   * markers are removed). The renderer MUST ignore chunks/done for any runId other than the most-
   * recently-started one (stale-run guard), and may 'ai:cancel' { runId } to stop an abandoned run
   * server-side. When no chat backend is reachable the run still completes via 'ask:done' carrying the
   * extractive fallback answer (delivered as one synthetic 'ask:chunk' before 'ask:done').
   */
  'ask:queryStream': { req: { question: string; accountIds?: AccountId[] }; res: { runId: string } }

  // ---- smart reply / smart compose (Phase 6) ----
  /**
   * Draft a suggested reply body for a thread. Returns a `runId` immediately; the suggested body then
   * streams as 'ai:chunk' { runId, delta } events and terminates with 'ai:done' { runId, text } (text
   * is the full accumulated body). `instruction` is an optional steer ("keep it short", "decline
   * politely"); when omitted a neutral helpful reply is produced. Context is built from the thread's
   * subject + recent message bodies (trimmed). The model is instructed to never fabricate facts. Works
   * with cloud or Ollama; with no LLM it streams a short templated draft. Stale runIds must be ignored.
   */
  'ai:draftReply': {
    req: { threadId: ThreadId; instruction?: string }
    res: { runId: string }
  }
  /**
   * Cancel an in-flight streaming AI run (an 'ask:queryStream' or 'ai:draftReply' identified by its
   * `runId`). Aborts the backend HTTP request server-side so it stops consuming tokens, rather than
   * just discarding its events client-side. Idempotent and safe for unknown/stale runIds (no-op). The
   * aborted run still emits its terminal 'ask:done'/'ai:done' so the renderer's run settles. The
   * renderer should call this when it starts a new ask/draft (superseding the prior one) or when the
   * user dismisses a streaming answer/draft.
   */
  'ai:cancel': { req: { runId: string }; res: { ok: true } }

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

  // ---- compose / send / drafts (Phase 2/WS3) ----
  /**
   * Queue an outgoing message to the durable outbox and return fast (the send happens async via the
   * outbox engine). If `draftId` is given the originating draft is deleted on successful send.
   * For a reply/forward, pass `inReplyToMessageId` — the handler resolves In-Reply-To/References +
   * the provider thread id from that message before sending.
   */
  'mail:send': {
    req: {
      accountId: AccountId
      to: EmailAddress[]
      cc?: EmailAddress[]
      bcc?: EmailAddress[]
      subject: string
      bodyText: string
      bodyHtml?: string | null
      attachments?: ComposeAttachment[]
      from?: string
      draftId?: string
      inReplyToMessageId?: MessageId
    }
    res: { ok: true }
  }
  /**
   * Local-first autosave of a compose draft, then a best-effort sync to the provider draft API
   * (create/update) persisting provider_draft_id. Idempotent: pass the returned draft id back on
   * subsequent saves. Cheap enough to call on a debounce.
   */
  'mail:saveDraft': {
    req: {
      draftId?: string
      accountId: AccountId
      to: EmailAddress[]
      cc?: EmailAddress[]
      bcc?: EmailAddress[]
      subject: string
      bodyText: string
      bodyHtml?: string | null
      attachments?: ComposeAttachment[]
      mode: DraftMode
      threadId?: ThreadId | null
      inReplyToMessageId?: MessageId | null
    }
    res: Draft
  }
  'mail:listDrafts': { req: { accountIds?: AccountId[] }; res: Draft[] }
  'mail:getDraft': { req: { id: string }; res: Draft }
  /** Delete a draft locally and, if it was synced, from the provider. */
  'mail:deleteDraft': { req: { id: string }; res: { ok: true } }

  // ---- triage / thread-granular write-back (Phase 2/WS4) ----
  /**
   * Each triage channel applies the local thread mutator immediately (fast, single-writer), records
   * an echo fingerprint per affected message so the provider's echo of our own write is suppressed on
   * the next delta sync, then fires the provider write-back fire-and-forget (failures surface as a
   * 'ui:toast' error, never blocking the UI).
   *
   * Folder-moving verbs (archive/trash/spam/move) return an `undoToken` good for ~12s: pass it to
   * 'mail:undo' to restore the prior per-message folder (inverse mutator + provider write-back).
   */
  'mail:archiveThread': { req: { threadId: ThreadId }; res: { ok: true; undoToken: string } }
  'mail:trashThread': { req: { threadId: ThreadId }; res: { ok: true; undoToken: string } }
  'mail:moveThread': {
    req: { threadId: ThreadId; folder: WellKnownFolder }
    res: { ok: true; undoToken: string }
  }
  'mail:markSpam': { req: { threadId: ThreadId }; res: { ok: true; undoToken: string } }
  'mail:notSpam': { req: { threadId: ThreadId }; res: { ok: true; undoToken: string } }
  /** Permanently delete every message in the thread (provider deletePermanently). NOT undoable. */
  'mail:deleteThread': { req: { threadId: ThreadId }; res: { ok: true } }
  'mail:markThreadRead': { req: { threadId: ThreadId; isRead: boolean }; res: { ok: true } }
  'mail:starThread': { req: { threadId: ThreadId; isStarred: boolean }; res: { ok: true } }

  // ---- snooze (Phase 6/WS5) ----
  /**
   * Snooze a thread until `untilMs` (epoch ms): it drops out of the inbox (and every non-snoozed
   * listing) and appears in the Snoozed view. The handler emits a synthetic 'sync:changeset' so the
   * renderer refetches its folder-scoped lists. A scheduler sweep auto-unsnoozes when the window
   * passes and raises a "back in inbox" nudge/notification.
   */
  'mail:snoozeThread': { req: { threadId: ThreadId; untilMs: number }; res: { ok: true } }
  /** Clear a thread's snooze immediately (e.g. from the Snoozed view); emits a changeset. */
  'mail:unsnooze': { req: { threadId: ThreadId }; res: { ok: true } }

  // ---- bulk triage (one call, no N round-trips) ----
  /** `op` fans out to the same per-thread logic. archive/trash/move return one undoToken covering all threads. */
  'mail:bulkTriage': {
    req:
      | { op: 'archive' | 'trash'; threadIds: ThreadId[] }
      | { op: 'move'; threadIds: ThreadId[]; folder: WellKnownFolder }
      | { op: 'delete'; threadIds: ThreadId[] }
      | { op: 'markRead'; threadIds: ThreadId[]; isRead: boolean }
    res: { ok: true; undoToken: string | null }
  }

  /** Restore the snapshot captured by a folder-moving triage verb. No-op (ok:false) if expired/unknown. */
  'mail:undo': { req: { undoToken: string }; res: { ok: boolean } }

  // ---- settings (Phase 8 / WS8) ----
  /**
   * Renderer-safe view of AppConfig. NEVER carries secrets/keys — whether a cloud BYOK key is set is
   * reflected only by the `hasKey` booleans on 'ai:status'. `quietHours.start/end` are MINUTES-since-
   * midnight (0..1439), inclusive start / exclusive end, wrapping midnight when start > end.
   */
  'settings:get': { req: Record<string, never>; res: SettingsView }
  /**
   * Partial update of the settings view. The `patch` is zod-validated at the handler boundary, then
   * persisted (atomically) via ConfigStore.update. Side effects by field:
   *   - chatProvider / chatModel / ollamaBaseUrl / ollamaModel / providerMode -> c.ai.reconfigure()
   *     (rebuilds the chat backend in place + re-probes; active provider falls back to Ollama when a
   *     cloud key is missing). providerMode also affects which adapters newly-added accounts use.
   *   - quietHours / notificationsEnabled -> read live by HeartbeatService/SnoozeEngine each tick (no
   *     restart needed; no explicit re-arm required).
   *   - theme -> persisted only; the renderer reads it and applies it (and may track 'system').
   * Returns the refreshed view.
   */
  'settings:set': { req: { patch: SettingsPatch }; res: SettingsView }
  /** Read a per-account signature (null when unset / account unknown). */
  'settings:getSignature': { req: { accountId: AccountId }; res: { signature: string | null } }
  /** Set (or clear, with null) a per-account signature. */
  'settings:setSignature': {
    req: { accountId: AccountId; signature: string | null }
    res: { ok: true }
  }

  // ---- auto-update (Phase 9 / WS9) ----
  /**
   * Manually trigger an update check (Settings "Check for updates" button). No-op in dev/unpackaged
   * builds (returns { ok:false, reason:'unsupported' }) so it never hits the feed off a packaged app.
   * Progress/results are surfaced asynchronously via 'ui:toast' (and the updater's own events); this
   * just returns whether a check was kicked off.
   */
  'app:checkForUpdates': {
    req: Record<string, never>
    res: { ok: boolean; reason?: 'unsupported' | 'disabled' | 'error' }
  }
}

/** Attachment payload the renderer sends with a compose/send request (base64 bytes inline). */
export interface ComposeAttachment {
  filename: string
  mimeType: string
  /** base64-encoded bytes */
  data: string
}

// Event channels (main -> renderer, fire-and-forget broadcast).
export interface IpcEventMap {
  'app:ready': { version: string }
  'sync:changeset': ChangeSet
  'sync:progress': SyncProgress
  'sync:status': SyncStatus
  'embedding:progress': { indexed: number; pending: number }
  /**
   * Streaming-ask token. `delta` is the incremental answer text for the run identified by `runId`
   * (from an 'ask:queryStream' invoke). Ignore any runId that isn't the renderer's current run.
   */
  'ask:chunk': { runId: string; delta: string }
  /**
   * Terminal event for an 'ask:queryStream' run: the full answer has streamed. `citations` are the
   * grounded sources (each an in-range [n] marker the answer emitted, mapped to a real retrieved
   * message); `usedLLM` is false when the extractive fallback produced the answer; `noEvidence` is
   * true when nothing relevant was retrieved.
   */
  'ask:done': { runId: string; citations: Citation[]; usedLLM: boolean; noEvidence: boolean }
  /** Streaming smart-reply token for an 'ai:draftReply' run. Ignore stale runIds. */
  'ai:chunk': { runId: string; delta: string }
  /** Terminal event for an 'ai:draftReply' run: `text` is the full accumulated reply body. */
  'ai:done': { runId: string; text: string }
  'labels:assigned': { messageId: MessageId; threadId: ThreadId; label: string; confidence: number }
  'nudge:new': Nudge
  'reminders:changed': Record<string, never>
  /**
   * The user clicked an OS notification (reminder/nudge/snooze-return). The main process focuses the
   * window (recreating it if it was closed) and emits this so the renderer navigates to the relevant
   * thread. `threadId` is null when the source nudge/reminder isn't thread-scoped.
   */
  'app:openThread': { threadId: ThreadId | null }
  /**
   * Open a fresh compose window/pane. Emitted by the application menu's "New Message" (Cmd+N), the
   * tray "Compose" item, and the OS deep-link handler (a clicked `mailto:` URL). When the source is a
   * mailto: link the parsed recipients/subject/body are passed so the renderer can pre-fill the draft;
   * all fields are optional (a bare menu/tray trigger carries none of them).
   */
  'compose:new': {
    to?: EmailAddress[]
    cc?: EmailAddress[]
    bcc?: EmailAddress[]
    subject?: string
    bodyText?: string
  }
  /** Open the settings panel. Emitted by the application menu "Settings…" item (Cmd+,). */
  'app:openSettings': Record<string, never>
  /** Focus the search input. Emitted by the application menu "Search" item (Cmd+F). */
  'app:focusSearch': Record<string, never>
  /** A queued send was delivered (Sent copy will arrive via the subsequent sync). */
  'mail:sent': { accountId: AccountId; draftId: string | null }
  /** A compose draft was created/updated/deleted; the renderer refreshes its drafts list. */
  'mail:draftsChanged': { accountId: AccountId }
  /**
   * Generic transient UI notification. Background failures (outbox send, sync, write-back) emit a
   * level:'error' toast so the user gets feedback instead of a silent log. When `undoToken` is set the
   * renderer may surface an Undo affordance that calls 'mail:undo' with it.
   */
  'ui:toast': {
    level: 'info' | 'success' | 'error'
    message: string
    undoToken?: string
  }
  /**
   * First-run on-device AI model download progress (emitted by the transformers.js embedder's
   * download callback). The renderer shows a dismissible "Downloading on-device AI model… NN%" banner.
   *   - phase:'downloading' carries best-effort byte counts + an aggregate `pct` (0..100). Byte fields
   *     are omitted for the brief pre-download/initiate window.
   *   - phase:'ready' the model is cached + loaded; the banner dismisses itself.
   *   - phase:'fallback' the transformers embedder failed and the deterministic hash embedder took
   *     over; search/labeling keep working, so the banner dismisses (the app was usable throughout).
   * The renderer must remain fully usable while downloading — this event is purely informational.
   */
  'ai:modelProgress': {
    phase: 'downloading' | 'ready' | 'fallback'
    /** bytes downloaded so far across files (best-effort; omitted before the first download chunk) */
    loaded?: number
    /** total bytes to download (best-effort; omitted until known) */
    total?: number
    /** aggregate percent 0..100 (best-effort; omitted until known) */
    pct?: number
  }
}

export type IpcChannel = keyof IpcRequestMap
export type IpcEvent = keyof IpcEventMap

export type IpcRequest<C extends IpcChannel> = IpcRequestMap[C]['req']
export type IpcResponse<C extends IpcChannel> = IpcRequestMap[C]['res']
