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
  AiLabelDef,
  Draft,
  DraftMode,
  DemoPersonaInfo,
  EmailAddress,
  ProviderFamily,
  WellKnownFolder,
  UnsubscribeResult
} from '../domain/model'
import type { ChangeSet, SyncProgress, SyncStatus } from '../domain/events'
import type { AICapabilities, OllamaModelInfo } from '../domain/ai'
import type { SearchResponse } from '../domain/search'
import type { Citation } from '../domain/ask'
import type { Reminder, Nudge, ReminderKind } from '../domain/reminders'
import type { SettingsView, SettingsPatch } from '../domain/settings'
import type { BriefResult } from '../domain/brief'
import type { AgentEvent } from '../domain/agent'
import type { AgentSession, SessionSummary, SessionGroup } from '../domain/sessions'
import type { DecomposeResult } from '../domain/decompose'

// Request/response channels (renderer -> main, awaited).
export interface IpcRequestMap {
  // ---- mail (Phase 2) ----
  'mail:listAccounts': { req: Record<string, never>; res: Account[] }
  /**
   * Current sync status for every account, read on renderer init. The live 'sync:status' event can be
   * emitted (e.g. a startup auth failure) before the renderer mounts and subscribes; this query seeds
   * the initial state so a dead-token account's reconnect prompt shows immediately, not only after the
   * next (heavily backed-off) sync attempt fires another event.
   */
  'mail:syncStatus': { req: Record<string, never>; res: SyncStatus[] }

  // ---- account management (Phase 2/8) ----
  // 'accounts:list' is intentionally NOT defined: 'mail:listAccounts' already covers it.
  /** Interactive add: construct provider, signIn(), persist account + tokens, kick off backfill. */
  'accounts:add': { req: { provider: ProviderFamily }; res: Account }
  /**
   * Interactive re-sign-in for an EXISTING account: re-runs the OAuth consent (e.g. to grant a newly
   * required scope or recover an expired token), keeping the account's id + already-synced mail and
   * cursor. No backfill — the existing cursor drives incremental sync.
   */
  'accounts:reauth': { req: { accountId: AccountId }; res: Account }
  /** Dispose provider, delete account (+ cascade messages/threads/labels/sync_state), emit changeset. */
  'accounts:remove': { req: { accountId: AccountId }; res: { ok: true } }

  // ---- demo mode (seeded persona mailboxes for demoing the app, no real OAuth) ----
  /** The available demo personas (CEO, CTO, Engineer, Celebrity) for the onboarding chooser. */
  'demo:listPersonas': { req: Record<string, never>; res: DemoPersonaInfo[] }
  /**
   * Create a demo account from a persona: builds a mock-* account seeded with that persona's static
   * inbox (50+ messages), persists it (tagged demo_persona), and kicks the same backfill+watch path as
   * a real account so the AI features run live on the seed. No OAuth.
   */
  'demo:create': { req: { personaId: string }; res: Account }
  /**
   * Inject one fresh inbound email into a demo account at runtime (the title-bar "Generate new email"
   * control). The body is AI-generated to fit the persona (optionally steered by `prompt`), falling back
   * to a template when no chat backend is reachable. It arrives live via the normal sync changeset, so
   * labeling/brief/reply-need all fire on it.
   */
  'demo:injectEmail': { req: { accountId: AccountId; prompt?: string }; res: { ok: true } }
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

  // ---- grounded UI actions (open a body link / add an .ics invite to the calendar) ----
  /** Open an external http(s) url (rejected otherwise) in the OS browser. */
  'ui:openExternal': { req: { url: string }; res: { ok: boolean } }
  /** Resolve a message's .ics attachment, write it to a temp file, and hand it to the OS calendar. */
  'ui:addToCalendar': { req: { messageId: MessageId; attachmentId: string }; res: { ok: boolean } }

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
   * List Ollama models currently installed in the configured daemon. Cheap re-probe of /api/tags;
   * returns an empty list when Ollama isn't reachable. Backs the renderer's per-role model picker so
   * the user can pick from installed tags without typing them.
   */
  'ai:listOllamaModels': {
    req: Record<string, never>
    res: { models: OllamaModelInfo[] }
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
  /**
   * Streaming grounded ask. Returns a `runId` immediately; the grounded answer then streams
   * as 'ask:chunk' { runId, delta } events and terminates with a single 'ask:done' { runId, ... }.
   * Citations are grounded against the retrieved set: every cited source corresponds to an in-range
   * [n] marker the answer actually emitted, mapped to a real retrieved message (dropped/hallucinated
   * markers are removed). The renderer MUST ignore chunks/done for any runId other than the most-
   * recently-started one (stale-run guard), and may 'ai:cancel' { runId } to stop an abandoned run
   * server-side. When no chat backend is reachable the run still completes via 'ask:done' carrying the
   * extractive fallback answer (delivered as one synthetic 'ask:chunk' before 'ask:done').
   */
  'ask:queryStream': { req: { question: string; accountIds?: AccountId[] }; res: { runId: string } }

  /** AI "decompose": break a thread into TL;DR / key points / asks / deadlines / a suggested reply.
   *  aiAvailable:false when the 'ask' route has no reachable backend (UI shows a connect-a-model note). */
  'email:decompose': { req: { threadId: ThreadId }; res: DecomposeResult }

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
   * Cheap gate for the inline auto-draft feature: decide whether the latest message in a thread
   * actually awaits a written reply from the user. Code-gates first (the latest message must be
   * INBOUND — not from one of the account's own aliases/email), then asks the Small-role model for a tiny
   * {needsReply,reason} JSON (feature:'replyNeed', temperature 0); on no backend / parse failure it
   * falls back to a response-cue heuristic that distinguishes written replies from actions completed
   * through a link, site, or app and suppresses one-way transactional notices, defaulting to
   * needsReply:false.
   */
  'ai:replyNeeded': {
    req: { threadId: ThreadId }
    res: { needsReply: boolean; reason: string }
  }
  /**
   * Auto-draft a suggested reply for a thread, inline. Like 'ai:draftReply' but PREFERS a frontier
   * cloud model and folds the per-account signature into the system prompt (the model ends with that
   * exact signature block). Returns a `runId` immediately; the body streams as 'autoreply:chunk'
   * { runId, delta } and terminates with 'autoreply:done' { runId, text }. Cancel via 'ai:cancel'.
   * Stale runIds must be ignored.
   */
  'ai:autoDraftReply': {
    req: { threadId: ThreadId }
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

  // ---- companion agent (agentic runs) ----
  /** Start an agentic run. Returns { runId } immediately; the agent's work streams as 'agent:event'
   *  { runId, event } and terminates with a single { type:'final' } (or 'error'/'unavailable'). */
  'agent:run': { req: { goal: string; accountIds?: AccountId[]; threadId?: ThreadId | null; sessionId?: string }; res: { runId: string } }
  /** Resolve a pending proposed action (propose+confirm). The renderer executes the action itself via
   *  its existing triage/compose store actions, then calls this with the outcome so the agent resumes. */
  'agent:approve': { req: { runId: string; actionId: string; approved: boolean; resultSummary?: string }; res: { ok: true } }
  /** Abort an in-flight agent run (aborts the backend request + rejects any pending approval). */
  'agent:cancel': { req: { runId: string }; res: { ok: true } }
  /** Answer a pending clarifying question (ask_user). Resumes the SAME suspended run with the user's
   *  reply as the tool result — does NOT start a new run, so the agent keeps full conversation context. */
  'agent:answer': { req: { runId: string; askId: string; text: string }; res: { ok: true } }
  /** Execute a batch unsubscribe in main (RFC 8058 one-click POST / mailto / link). Per-message results
   *  come back so the renderer can summarize and open any link/mailto opt-outs the user must finish. */
  'unsubscribe:execute': { req: { messageIds: MessageId[] }; res: { results: UnsubscribeResult[] } }

  // ---- companion sessions (persisted agent conversations + manual groups) ----
  /** Sidebar payload: every session (transcript-less summaries, newest-activity first) + the groups. */
  'sessions:list': { req: Record<string, never>; res: { sessions: SessionSummary[]; groups: SessionGroup[] } }
  /** Full session including its parsed transcript (AgentEvent[]); null when the id is unknown. */
  'sessions:get': { req: { id: string }; res: AgentSession | null }
  'sessions:create': { req: { title: string; goal?: string; groupId?: string | null }; res: AgentSession }
  'sessions:rename': { req: { id: string; title: string }; res: { ok: true } }
  'sessions:delete': { req: { id: string }; res: { ok: true } }
  /** Move a session into a manual group (null = ungrouped). */
  'sessions:move': { req: { id: string; groupId: string | null }; res: { ok: true } }
  'sessionGroups:create': { req: { name: string }; res: SessionGroup }
  'sessionGroups:rename': { req: { id: string; name: string }; res: { ok: true } }
  'sessionGroups:delete': { req: { id: string }; res: { ok: true } }

  // ---- contacts (compose autocomplete) ----
  /**
   * Autocomplete recipient suggestions mined from existing mail (no contacts table): every address
   * seen in from/to/cc across stored messages, aggregated by lowercased email with a frequency count,
   * the most-recent `lastSeen` timestamp, and a representative display name. `query` matches the email
   * or name (case-insensitive substring); `accountIds` scopes the search; `limit` caps the result
   * (default 8). Ordered by frequency desc, then recency.
   */
  'contacts:search': {
    req: { query: string; accountIds?: AccountId[]; limit?: number }
    res: ContactSuggestion[]
  }

  // ---- compose assist (Phase 6) ----
  /**
   * AI compose assist: generate or rewrite a compose body. Returns a `runId` immediately; the result
   * streams as 'ai:chunk' { runId, delta } events and terminates with 'ai:done' { runId, text } (the
   * full accumulated body), exactly like 'ai:draftReply'. `kind` selects the operation (generate a new
   * body from `instruction`, or rewrite the given `bodyText`: improve/shorten/formal/friendly/grammar).
   * `subject`/`to` give the model light context. The model is told to output ONLY the body and never
   * fabricate facts. Cancel via 'ai:cancel'. With no LLM it falls back (a short template for 'generate',
   * the unchanged body for the rewrite kinds). Stale runIds must be ignored.
   */
  'ai:composeAssist': {
    req: {
      kind: ComposeAssistKind
      instruction?: string
      subject?: string
      bodyText: string
      to?: string
      threadId?: ThreadId | null
    }
    res: { runId: string }
  }

  // ---- briefing mode ----
  /** Return the cached shared inbox Brief used by Companion: deterministic counts/items plus optional
   *  Utility-model prose/ranking. A grounded extractive projection remains available without a model. */
  'brief:get': { req: { accountIds?: AccountId[]; localOnly?: boolean }; res: BriefResult }
  /** Dismiss a brief item: suppress its thread from the brief until a newer message arrives.
   *  Anchored to messageId (the thread's last message id) so a fresh reply re-raises it. */
  'brief:dismiss': { req: { threadId: ThreadId; messageId: MessageId }; res: { ok: true } }
  /** Undo a dismissal so the thread can surface in the brief again. */
  'brief:undismiss': { req: { threadId: ThreadId }; res: { ok: true } }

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
  /** Re-run the heartbeat detectors on demand (action-needed mail, due reminders), then return the
   *  refreshed active set. Backs the Nudges page Refresh button — nudges:list only re-reads. */
  'nudges:refresh': { req: Record<string, never>; res: Nudge[] }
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

  // ---- AI labels (dynamic classification taxonomy) ----
  'aiLabels:list': { req: Record<string, never>; res: AiLabelDef[] }
  'aiLabels:create': {
    req: { name: string; description: string; color: string }
    res: AiLabelDef
  }
  'aiLabels:update': {
    req: { id: LabelId; name?: string; description?: string; color?: string; sortOrder?: number }
    res: AiLabelDef
  }
  'aiLabels:delete': { req: { id: LabelId }; res: { ok: true } }
  /** fire-and-forget; progress arrives via batched 'labels:assigned' events */
  'aiLabels:reclassify': { req: Record<string, never>; res: { ok: true } }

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
  /**
   * Open a fresh compose in a SEPARATE top-level window (used when the user prefers a detached
   * composer over the in-app overlay). The main process creates the window, loads the renderer at the
   * `#compose` route, and once it's loaded sends 'compose:new' with the (optional) prefill to THAT
   * window only. Resolves once the window is created.
   */
  'compose:openWindow': {
    req: {
      to?: EmailAddress[]
      cc?: EmailAddress[]
      bcc?: EmailAddress[]
      subject?: string
      bodyText?: string
    }
    res: { ok: true }
  }
  /**
   * Pop an in-progress inline compose OUT into a new detached top-level window. The main process
   * creates the window and, once loaded, sends 'compose:hydrate' with the full handoff state to THAT
   * window only. The originating (inline) window clears its compose afterward; the autosaved draft
   * persists and `draftId` travels in the state so editing continues on the same draft.
   */
  'compose:popOut': { req: { state: ComposeHandoff }; res: { ok: true } }
  /**
   * Pop a detached compose window's in-progress draft back IN to the main window inline. The main
   * process focuses/restores the main window and sends 'compose:hydrate' with the full handoff state
   * to it; the detached window closes after handing the draft back.
   */
  'compose:popIn': { req: { state: ComposeHandoff }; res: { ok: true } }
  /**
   * Sent by a detached compose window once its renderer has mounted and registered its
   * 'compose:new'/'compose:hydrate' listeners. The main process buffers that window's pending
   * prefill/hydrate payload at creation and flushes it only on this signal — closing the race where
   * 'did-finish-load' (DOM load) can fire before React mounts and a pushed payload would be lost.
   */
  'compose:ready': { req: Record<string, never>; res: { ok: true } }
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
   *   - ollamaBaseUrl / aiRouting -> c.ai.reconfigure() rebuilds the chat backend in place + re-probes;
   *     each role's reachability is reflected by AICapabilities.roles[role].available.
   *   - quietHours / notificationsEnabled -> read live by HeartbeatService/SnoozeEngine each tick (no
   *     restart needed; no explicit re-arm required).
   *   - theme / writerPrompt -> persisted only; the renderer reads theme + applies it, and the writer
   *     prompt is read live by smart-reply/compose-assist on each call.
   * Returns the refreshed view.
   */
  'settings:set': { req: { patch: SettingsPatch }; res: SettingsView }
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

  // ---- native context menus ----
  /**
   * Pop a native (OS) right-click menu for a list-mode thread row at the current cursor and resolve
   * with the chosen action key (or null if dismissed). The menu is purely presentational — the
   * renderer owns every mutation, so this returns a string the row maps back onto its store actions.
   * State flags drive the toggle labels: `isRead` (Mark as read ↔ unread), `snoozed` (Snooze ↔
   * Unsnooze), `inSpam` (Mark as spam ↔ Not spam).
   *
   * Action keys: 'open' | 'markRead' | 'markUnread' | 'archive' | 'delete' | 'spam' | 'notSpam' |
   * 'unsnooze' | `snooze:${SnoozePresetKey}` | `move:${WellKnownFolder}`.
   */
  'menu:threadContext': {
    req: { isRead: boolean; snoozed: boolean; inSpam: boolean }
    res: { action: string | null }
  }

  // ---- dev status menu (dev-only) ----
  /** Pull the current background-process snapshot for the dev status menu. Empty snapshot in prod. */
  'dev:getStatus': { req: Record<string, never>; res: DevStatusSnapshot }
  /** Pull the current LLM-call ring buffer for the dev inspector. Empty in prod. */
  'dev:getLlmCalls': { req: Record<string, never>; res: LlmCallSnapshot }
}

/** One background/async process surfaced in the dev status menu. */
export interface DevProcess {
  id: 'sync' | 'embeddings' | 'labeling' | 'model' | 'outbox'
  label: string /* human label, e.g. 'Mail sync', 'Embeddings', 'Labeling', 'AI model', 'Outbox' */
  state: 'idle' | 'running' | 'error' | 'done'
  detail: string /* one-line human detail, e.g. 'Backfill 1200 / 4000' or 'Indexed 320, 18 pending' */
  /** 0..1 fraction when known (drives a progress bar); omit when unknown */
  progress?: number
  /** cumulative counter when relevant (e.g. labels assigned this session) */
  count?: number
  /** epoch millis of last update (current wall-clock time) */
  updatedAt: number
}

// ---- dev LLM inspector (dev-only) ----

/** Which app feature triggered an LLM call (tags a record in the dev inspector). */
export type LlmFeature =
  | 'brief'
  | 'companion'
  | 'labeling'
  | 'nlquery'
  | 'smartReply'
  | 'composeAssist'
  | 'replyNeed'
  | 'catchup'
  | 'decompose'
  | 'selftest'
  | 'other'

/**
 * One captured LLM call for the dev-only inspector. NEVER carries API keys/secrets: the backends
 * build it from request messages (role + content only), token usage, finish reason, and the
 * accumulated response text — never from the provider auth or the raw ChatOptions object.
 */
export interface LlmCallRecord {
  /** Monotonic id assigned by the telemetry service (stable React key). */
  id: string
  /** Unix ms when the call STARTED. */
  startedAt: number
  /** Wall-clock duration of the call in ms (start → stream end / error). */
  durationMs: number
  provider: 'anthropic' | 'openai' | 'ollama'
  model: string
  feature: LlmFeature
  /** Which AIService method produced it. */
  method: 'chatStream' | 'chatWithToolsStream'
  tokensIn: number | null
  tokensOut: number | null
  /** Anthropic prompt-cache accounting; null for non-Anthropic / unavailable. */
  cacheReadTokens: number | null
  cacheCreationTokens: number | null
  /** AI SDK finishReason ('stop' | 'length' | 'tool-calls' | …); null if unavailable. */
  finishReason: string | null
  /** Raw request messages, role + content only (NO options object, NO keys). JSON-stringified. */
  requestMessages: string
  /** Raw accumulated response text. */
  responseText: string
  /** Error message if the call threw/streamed an error; null on success. */
  error: string | null
}

/** The dev inspector's ring buffer of recent LLM calls (newest-first, capped). */
export interface LlmCallSnapshot {
  calls: LlmCallRecord[]
}

/** Full snapshot pushed to the renderer dev menu. */
export interface DevStatusSnapshot {
  /** stable order: sync, embeddings, labeling, model, outbox */
  processes: DevProcess[]
  /** drives the title-bar icon color */
  overall: 'idle' | 'running' | 'error'
}

/**
 * A recipient autocomplete suggestion mined from existing mail (no contacts table). `frequency` is how
 * many stored messages referenced this address (from/to/cc); `lastSeen` is the most-recent such message
 * date (epoch ms). `name` is a representative display name (may be absent if every occurrence was bare).
 */
export interface ContactSuggestion {
  email: string
  name?: string
  frequency: number
  lastSeen: number
}

/** The compose-assist operations. 'generate' writes a new body from an instruction; the rest rewrite. */
export type ComposeAssistKind = 'generate' | 'improve' | 'shorten' | 'formal' | 'friendly' | 'grammar'

/** Attachment payload the renderer sends with a compose/send request (base64 bytes inline). */
export interface ComposeAttachment {
  filename: string
  mimeType: string
  /** base64-encoded bytes */
  data: string
}

/**
 * A full, serializable snapshot of an in-progress compose, handed between windows for pop-out/pop-in.
 * Structurally identical to the renderer's ComposeState; carried by 'compose:popOut'/'compose:popIn'
 * and delivered to the receiving window via 'compose:hydrate'. `draftId` travels with it so the same
 * autosaved draft keeps being edited across the handoff.
 */
export interface ComposeHandoff {
  draftId: string | null
  accountId: AccountId
  mode: 'new' | 'reply' | 'forward'
  threadId: ThreadId | null
  inReplyToMessageId: MessageId | null
  to: string
  cc: string
  bcc: string
  showCcBcc: boolean
  subject: string
  bodyText: string
  bodyHtml: string
  attachments: ComposeAttachment[]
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
  /** Streaming auto-draft token for an 'ai:autoDraftReply' run. Ignore stale runIds. */
  'autoreply:chunk': { runId: string; delta: string }
  /** Terminal event for an 'ai:autoDraftReply' run: `text` is the full accumulated reply body. */
  'autoreply:done': { runId: string; text: string }
  /** One streamed agent event for the run identified by runId. Ignore stale runIds in the renderer. */
  'agent:event': { runId: string; event: AgentEvent }
  /** A persisted session changed (created/renamed/deleted/moved, a group op, or a run appended an
   *  event). The renderer re-reads sessions:list (and the open session if `id` matches). */
  'sessions:updated': { id: string }
  /** One completed classification batch. The message fields identify the last assigned row; `count`
   *  is the number assigned in this batch, allowing progress without an event storm per message. */
  'labels:assigned': {
    messageId: MessageId
    threadId: ThreadId
    label: string
    confidence: number
    count: number
  }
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
  /**
   * Restore a full in-progress compose in a specific window (pop-out/pop-in). Sent targeted (NOT
   * broadcast) to the intended window only: the freshly-created detached window for a pop-out, or the
   * focused main window for a pop-in. The renderer hydrates its compose state directly from `state`.
   */
  'compose:hydrate': { state: ComposeHandoff }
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
  /**
   * Dev-only: a throttled live snapshot of what AI/background work is happening (mail sync,
   * embeddings, labeling, AI model, outbox), aggregated from the in-process EventBus and pushed at
   * most ~4×/sec. Emitted only in unpackaged/dev builds; the renderer's dev status menu reads it.
   */
  'dev:status': DevStatusSnapshot
  /**
   * Dev-only: a throttled (≤4×/sec) snapshot of the most recent LLM calls (newest-first, capped) with
   * provider/model/feature, tokens in/out, duration, finish reason, cache tokens, raw request +
   * response, and any error. NEVER contains API keys. Emitted only in unpackaged/dev builds; the
   * renderer's LLM inspector reads it.
   */
  'dev:llmCall': LlmCallSnapshot
}

export type IpcChannel = keyof IpcRequestMap
