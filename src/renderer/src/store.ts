import { create } from 'zustand'
import { invoke } from './ipc/client'
import { fmtWhen } from './components/snooze'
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
  WellKnownFolder
} from '@shared/domain/model'
import type {
  ComposeAttachment,
  ContactSuggestion,
  ComposeAssistKind,
  ComposeHandoff,
  DevStatusSnapshot,
  LlmCallRecord,
  LlmCallSnapshot
} from '@shared/ipc/contract'
import type { ThreadId, MessageId, LabelId, AccountId } from '@shared/domain/ids'
import type { SyncStatus, ChangeSet } from '@shared/domain/events'
import type { AICapabilities, OllamaModelInfo } from '@shared/domain/ai'
import type { SearchResultItem, SearchFilters } from '@shared/domain/search'
import type { AskResult, Citation } from '@shared/domain/ask'
import type { Brief, BriefItem } from '@shared/domain/brief'
import type { Nudge, Reminder } from '@shared/domain/reminders'
import type { SettingsView, SettingsPatch } from '@shared/domain/settings'
import type { AgentEvent } from '@shared/domain/agent'
import type { SessionSummary, SessionGroup } from '@shared/domain/sessions'
import type { UiAction } from '@shared/domain/ui-dsl'
import type { EmailBreakdown } from '@shared/domain/decompose'
import { foldAgentEvent, reduceAgentEvents, findStep, mapSteps } from './agentVm'
import type { AgentRun, AgentStepVM } from './agentVm'
import { applyTheme } from './theme'
import {
  htmlToPlainText,
  plainTextToHtml,
  sanitizeComposeHtml
} from './components/richText'

/**
 * Fold the active account scope into an IPC payload: a specific account narrows to `{ accountIds: [id] }`;
 * null ("All accounts") passes nothing, so the main-process services see all accounts.
 */
const acctScope = (id: AccountId | null): { accountIds?: AccountId[] } =>
  id ? { accountIds: [id] } : {}

/**
 * The two product modes: Mail (`list`) and Companion. The former Focus/Brief surface now lives as the
 * empty Companion session's landing page rather than a third top-level mode.
 */
export type Tab = 'list' | 'companion'

/**
 * First-run on-device AI model-download banner state. `visible` drives the non-blocking banner; `pct`
 * is the best-effort aggregate percent (null until known). Mirrors the 'ai:modelProgress' event. The
 * banner auto-dismisses on phase:'ready'/'fallback' and can be dismissed by the user (`dismissed`).
 */
export interface ModelDownloadState {
  visible: boolean
  /** User explicitly dismissed the banner — never re-show it for this session even on more progress. */
  dismissed: boolean
  pct: number | null
  loaded: number | null
  total: number | null
}

const EMPTY_MODEL_DOWNLOAD: ModelDownloadState = {
  visible: false,
  dismissed: false,
  pct: null,
  loaded: null,
  total: null
}

/** Page size for the inbox + search infinite-scroll fetches. */
export const PAGE_SIZE = 100

/**
 * Sync pages and label batches can emit many events in a short burst. Re-querying the authoritative
 * thread list (and, in Focus, regenerating the Brief) once per message creates an IPC/SQLite storm.
 * Coalesce those background invalidations while keeping explicit user-triggered refreshes immediate.
 */
const BACKGROUND_RECONCILE_MS = 250
let backgroundReconcileTimer: ReturnType<typeof setTimeout> | null = null

function scheduleBackgroundReconcile(get: () => AppState): void {
  if (backgroundReconcileTimer !== null) return
  backgroundReconcileTimer = setTimeout(() => {
    backgroundReconcileTimer = null
    const state = get()
    void state.refreshThreads()
    if (state.tab === 'companion' && !state.agentRun && !state.briefLoading)
      void state.loadBrief({ localOnly: true })
  }, BACKGROUND_RECONCILE_MS)
}

/**
 * Dedicated search-results view state. `active` flips the main pane from the inbox folder listing to
 * a search-results listing. `query` is the raw text the user typed; `items`/`total`/`filters`/`text`/
 * `pureFilter` mirror the last SearchResponse; `offset` tracks pagination and `hasMore` is true while
 * more pages may exist. `loading` covers the first page; `loadingMore` covers subsequent pages.
 */
export interface SearchViewState {
  active: boolean
  query: string
  items: SearchResultItem[]
  total: number
  filters: SearchFilters
  text: string
  pureFilter: boolean
  offset: number
  hasMore: boolean
  loading: boolean
  loadingMore: boolean
  /** monotonically increasing token so stale debounced/paged responses are discarded */
  runId: number
}

const EMPTY_SEARCH: SearchViewState = {
  active: false,
  query: '',
  items: [],
  total: 0,
  filters: {},
  text: '',
  pureFilter: false,
  offset: 0,
  hasMore: false,
  loading: false,
  loadingMore: false,
  runId: 0
}

/**
 * A transient toast in the on-screen stack. An Undo affordance is shown when either `undoToken`
 * (server-side, replayed via mail:undo) or `onUndo` (a client-side restore callback) is set.
 */
export interface Toast {
  id: string
  level: 'info' | 'success' | 'error'
  message: string
  undoToken?: string
  /** client-side Undo: run this to reverse the action (e.g. resurface a dismissed brief item). */
  onUndo?: () => void | Promise<void>
}

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[]
  usedLLM?: boolean
  pending?: boolean
  /** The ask:queryStream run that owns this assistant turn (stale-run guard for streamed deltas). */
  runId?: string
}

interface ThreadDetail {
  thread: Thread
  messages: Message[]
}

/**
 * In-memory compose form. Attachment bytes (base64) live here because a saved draft only
 * round-trips attachment metadata (DraftsRepo persists size=0/no bytes) — the UI must keep the
 * bytes and re-supply them on mail:send.
 */
export interface ComposeState {
  /** persisted draft id once an autosave has happened (else null for a brand-new compose) */
  draftId: string | null
  accountId: AccountId
  mode: DraftMode
  /** reply/forward target thread, else null */
  threadId: ThreadId | null
  /** canonical message id being replied to, else null */
  inReplyToMessageId: MessageId | null
  to: string
  cc: string
  bcc: string
  showCcBcc: boolean
  subject: string
  /** Plain-text body. Derived from bodyHtml on save/send; also the text/plain MIME part + snippet. */
  bodyText: string
  /** Rich-text (WYSIWYG) body produced by the compose editor; sent as the text/html MIME part. */
  bodyHtml: string
  attachments: ComposeAttachment[]
}

/** Prefill payload accepted by openCompose for reply/forward/draft entry points. */
export interface ComposePrefill {
  draftId?: string | null
  accountId?: AccountId
  threadId?: ThreadId | null
  inReplyToMessageId?: MessageId | null
  to?: EmailAddress[]
  cc?: EmailAddress[]
  bcc?: EmailAddress[]
  subject?: string
  bodyText?: string
  /** Optional rich-text body (reply/forward quote when the original had HTML). */
  bodyHtml?: string
  attachments?: ComposeAttachment[]
  /**
   * When true, openCompose must NOT prepend the account signature — the supplied body is already
   * signed (e.g. an AI auto-draft whose text the model integrated the signature into).
   */
  skipSignature?: boolean
}

/**
 * Lifecycle of the inline "AI draft" reply card surfaced when an inbound thread awaits the user's
 * reply: 'classifying' (Ollama deciding if a reply is needed), 'drafting' (frontier cloud streaming
 * the body), 'ready' (editable draft awaiting send), 'sending' (mail:send in flight).
 */
export type AutoReplyStatus = 'classifying' | 'drafting' | 'ready' | 'sending'

/**
 * The single in-flight auto-draft reply for the currently-open thread, or null when none. `text` is
 * the accumulating/edited draft body; `runId` keys the autoreply:chunk/done stream (null until the
 * draft run starts); `reason` is the classifier's one-line rationale.
 */
export interface AutoReplyState {
  threadId: ThreadId
  status: AutoReplyStatus
  text: string
  runId: string | null
  reason: string
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Derive a short session title from a run goal: the first line, trimmed to ~40 chars (ellipsised when
 * longer). Falls back to 'New task' for a blank goal. Used to name a freshly-created Companion session.
 */
function deriveTitle(goal: string): string {
  const first = goal.split('\n')[0]?.trim() ?? ''
  if (!first) return 'New task'
  return first.length > 40 ? `${first.slice(0, 40).trimEnd()}…` : first
}

/**
 * Events for a run we've started locally but not yet stamped with its server runId (the
 * invoke('agent:run') round-trip hasn't resolved). The main process can emit the first
 * narration/tool_call before that returns; we buffer those here and flush the ones matching the
 * stamped runId (discarding any from a superseded prior run, which carry a different runId).
 */
let pendingAgentEvents: { runId: string; event: AgentEvent }[] = []

/**
 * The threads actually rendered in the inbox list: the folder-scoped `threads` narrowed by the
 * active AI/user label tab. Single source of truth so InboxPane render order and keyboard `j/k`
 * navigation stay aligned.
 */
/**
 * Sentinel `activeLabel` value for the "Unread" filter chip. Lives in the same slot as a label name
 * so the FilterBar/Sidebar API stays uniform (one filter selected at a time, mutually exclusive
 * with the label tabs and "All").
 */
export const UNREAD_FILTER = '__unread__'

export function visibleThreads(
  s: Pick<AppState, 'threads' | 'activeLabel' | 'selectedThreadId'>
): Thread[] {
  if (s.activeLabel === UNREAD_FILTER) {
    // Pin the thread the user is currently reading: it stays visible even after the open action
    // marks it read, so it doesn't fall out from under them. Selecting a different row drops the
    // pin on the previous one — at that point a now-read thread can fade out of the Unread list.
    return s.threads.filter((t) => t.unreadCount > 0 || t.id === s.selectedThreadId)
  }
  return s.activeLabel
    ? s.threads.filter((t) => t.labels.some((l) => l.name === s.activeLabel))
    : s.threads
}

/**
 * In-place optimistic patch of a single thread row in the `threads` array (no full refetch).
 * The mapper receives the matched thread and returns its replacement.
 */
function patchThread(
  set: (partial: Partial<AppState>) => void,
  get: () => AppState,
  id: ThreadId,
  map: (t: Thread) => Thread
): void {
  const threads = get().threads
  let changed = false
  const next = threads.map((t) => {
    if (t.id !== id) return t
    changed = true
    return map(t)
  })
  if (changed) set({ threads: next })
}

/**
 * Remove a thread from the inbox list (archive/trash/move out of view) and, if it was the open
 * or selected thread, advance selection to the next visible row (or previous if it was last) and
 * load that thread's detail. Used by the triage verbs so the reading pane never strands.
 */
function removeThreadAndAdvance(
  set: (partial: Partial<AppState>) => void,
  get: () => AppState,
  id: ThreadId
): void {
  const s = get()
  const idx = s.threads.findIndex((t) => t.id === id)
  const remaining = s.threads.filter((t) => t.id !== id)
  const nextSel = new Set(s.selected)
  nextSel.delete(id)
  set({ threads: remaining, selected: nextSel })

  if (s.selectedThreadId === id) {
    const nextThread = remaining[idx] ?? remaining[idx - 1] ?? null
    if (nextThread) {
      void get().selectThread(nextThread.id, false)
    } else {
      set({ detail: null, selectedThreadId: null })
    }
  }
}

/**
 * True when this renderer IS a detached compose window (route '#compose'). The main process sets
 * window.__composeWindow on these. Such a window closes itself once its message is sent/discarded.
 */
function isComposeWindow(): boolean {
  return !!(window as unknown as { __composeWindow?: boolean }).__composeWindow
}

/** Close the detached compose window once its message is sent or discarded (no-op in the main window). */
function closeComposeWindowIfDetached(): void {
  if (isComposeWindow()) window.close()
}

function fmtAddr(a: EmailAddress): string {
  return a.name ? `${a.name} <${a.email}>` : a.email
}

function fmtAddrList(list: EmailAddress[] | undefined): string {
  return (list ?? []).map(fmtAddr).join(', ')
}

/** Parse a comma/semicolon-separated address field into EmailAddress[]. Tolerant of `Name <a@b>`. */
export function parseAddrList(raw: string): EmailAddress[] {
  return raw
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((token) => {
      const m = token.match(/^(.*?)<([^>]+)>$/)
      if (m) {
        const name = m[1].trim()
        return name ? { name, email: m[2].trim() } : { email: m[2].trim() }
      }
      return { email: token }
    })
}

interface AppState {
  ready: boolean
  accounts: Account[]
  labels: Label[]
  /** The user-editable AI classification taxonomy (labels with kind='category'). */
  aiLabels: AiLabelDef[]
  threads: Thread[]
  /**
   * Active well-known folder scope (Inbox/Sent/…). Drives mail:listThreads folder filtering.
   * Defaults to 'inbox'. `null` means "all folders mixed" (legacy behavior).
   */
  activeFolder: WellKnownFolder | null
  /**
   * True while the Snoozed view is active. When set, mail:listThreads is called with snoozed:true
   * (folder is ignored) and only currently-snoozed threads are shown.
   */
  snoozedView: boolean
  /** Active AI/user label filter applied on top of the folder scope (display-name match). */
  activeLabel: string | null
  selectedThreadId: ThreadId | null
  /** Multi-select set for bulk triage. Empty when nothing is checked. */
  selected: Set<ThreadId>
  /** Anchor for shift-click range selection (last single-toggled row), else null. */
  selectionAnchor: ThreadId | null
  detail: ThreadDetail | null
  /** Transient toast stack (newest last). Auto-dismissed by the renderer. */
  toasts: Toast[]
  /** True while the keyboard shortcuts cheat-sheet overlay is open. */
  shortcutsOpen: boolean
  syncStatuses: SyncStatus[]
  aiStatus: AICapabilities | null
  /** Installed Ollama models for the per-role model picker (refreshed via fetchOllamaModels). */
  ollamaModels: OllamaModelInfo[]
  /** First-run on-device AI model-download banner state (see ModelDownloadState). */
  modelDownload: ModelDownloadState
  /**
   * DEV-ONLY: latest background-process status snapshot ('dev:status' event), or null until the first
   * 'dev:getStatus' seed/event arrives. Drives the dev status menu in the title bar. Never populated
   * in a packaged build (the event never fires and the seed is dev-gated).
   */
  devStatus: DevStatusSnapshot | null
  /** DEV-ONLY: whether the title-bar dev background-process dropdown is open. */
  devPanelOpen: boolean
  /**
   * DEV-ONLY: ring buffer of recent LLM calls (newest-first, capped at 50), seeded from
   * 'dev:getLlmCalls' and updated via the 'dev:llmCall' event. Drives the LLM-calls section of the
   * title-bar Background-processes dev menu. Empty in a packaged build (the event never fires).
   */
  llmCalls: LlmCallRecord[]
  /** Renderer-safe settings view (settings:get), or null until first load. */
  settings: SettingsView | null
  /** True while a settings:get/set round-trip is in flight (drives the panel's busy state). */
  settingsBusy: boolean
  nudges: Nudge[]
  reminders: Reminder[]
  /** Dedicated search-results view (header search bar). See SearchViewState. */
  search: SearchViewState
  /**
   * True while a folder page-fetch (mail:listThreads) is in flight for infinite scroll. Guards
   * against duplicate next-page fetches when the scroll sentinel fires repeatedly.
   */
  threadsLoadingMore: boolean
  /** False once a folder listing has returned a short (< PAGE_SIZE) page — no more pages to fetch. */
  threadsHasMore: boolean
  ask: AskResult | null
  asking: boolean
  /** The current shared inbox Brief rendered on the empty Companion landing page. */
  brief: Brief | null
  /** True while a brief:get round-trip is in flight. */
  briefLoading: boolean
  /**
   * The top-bar two-mode switcher: regular Mail or the Companion workspace.
   */
  tab: Tab
  /**
   * Compatibility shim: true in Companion, where the Brief now lives; false in Mail.
   */
  briefMode: boolean
  /** False once brief:get reports AI is unavailable — drives the "connect an AI model" empty state. */
  briefAiAvailable: boolean
  chat: ChatTurn[]
  chatAsking: boolean
  /** The current agentic Companion run (the agent workspace), or null when idle. */
  agentRun: AgentRun | null
  /** runId of the live agent:run; events for any other runId are ignored (stale guard). */
  agentRunId: string | null
  /**
   * Persisted Companion sessions (transcript-less summaries), newest-updated first. The left sessions
   * sidebar lists these, grouped by `sessionGroups`. Loaded on boot + refreshed on 'sessions:updated'.
   */
  sessions: SessionSummary[]
  /** User-created manual session groups (folders), ordered by sortOrder. */
  sessionGroups: SessionGroup[]
  /**
   * The currently-open session's id, or null for a fresh/blank "New task" (no persisted row yet — the
   * row is created when the first run starts, see runAgent). selectSession sets this + rebuilds agentRun.
   */
  activeSessionId: string | null
  /**
   * Per-thread AI "decomposition" (TL;DR / key points / asks / deadlines / suggested reply), keyed by
   * threadId. Populated on demand via decomposeEmail; cached so a second open is instant.
   */
  decompositions: Record<string, { loading: boolean; breakdown?: EmailBreakdown; error?: string }>
  /** runId of the most-recently-started ask:queryStream run; deltas for any other runId are ignored. */
  askRunId: string | null
  /** runId of the in-flight ai:draftReply stream, else null. Deltas for stale runIds are dropped. */
  draftRunId: string | null
  /** true while an ai:draftReply suggestion is streaming into the composer. */
  draftingReply: boolean
  /**
   * The inline "AI draft" reply card for the currently-open thread, or null when none. Drives the
   * pop-in card in the reading pane; lifecycle classifying→drafting→ready→sending. See maybeAutoReply.
   */
  autoReply: AutoReplyState | null
  /**
   * Thread ids already considered for an auto-draft reply THIS session (whether or not a draft was
   * produced). Prevents re-classifying/re-drafting — and re-drafting after dismiss — on reopen.
   */
  handledAutoReply: Set<ThreadId>
  /** runId of the in-flight ai:composeAssist stream, else null. Deltas for stale runIds are dropped. */
  composeAssistRunId: string | null
  /** true while an ai:composeAssist (generate/rewrite) result is streaming into the composer. */
  composeAssisting: boolean
  /** the kind of the in-flight compose-assist run (generate/improve/…), else null. Drives per-button busy UI. */
  composeAssistKind: ComposeAssistKind | null
  // Companion-layout UI state
  companionOpen: boolean
  companionFull: boolean
  sidebarOpen: boolean
  cmdkOpen: boolean
  settingsOpen: boolean
  nudgesOpen: boolean
  /** provider family currently being signed in via accounts:add, or null when idle */
  addingAccount: ProviderFamily | null
  /** last account add/remove error message, surfaced in onboarding/settings */
  accountError: string | null
  /** Inbox/brief/companion scope: a specific account, or null for "All accounts". */
  selectedAccountId: AccountId | null
  /** available demo personas (demo:listPersonas), loaded at init; drives the onboarding chooser */
  demoPersonas: DemoPersonaInfo[]
  /** persona id currently being spun up via demo:create, or null when idle */
  creatingDemo: string | null
  /** true while a demo:injectEmail round-trip is in flight (title-bar "Generate email") */
  injectingDemo: boolean
  /** thread ids currently highlighted ("surfaced") in the inbox by a companion answer */
  surfaced: ThreadId[]
  /** width of the inbox list column in px (resizable + persisted) */
  inboxWidth: number
  /** width of the left sidebar in px (resizable + persisted) */
  sidebarWidth: number

  // ---- compose ----
  /** active compose form, or null when the composer is closed */
  compose: ComposeState | null
  /** true while a send/saveDraft round-trip is in flight */
  composeBusy: boolean
  /** last compose error surfaced in the composer, else null */
  composeError: string | null
  /** drafts list for the Drafts folder view (mail:listDrafts) */
  drafts: Draft[]

  init: () => Promise<void>
  setCompanion: (on: boolean) => void
  setCompanionFull: (on: boolean) => void
  setSidebar: (on: boolean) => void
  setCmdk: (on: boolean) => void
  setSettings: (on: boolean) => void
  setNudges: (on: boolean) => void
  addAccount: (provider: ProviderFamily) => Promise<void>
  reconnectAccount: (accountId: AccountId) => Promise<void>
  removeAccount: (accountId: AccountId) => Promise<void>
  /** Set the active account scope (null = all). Re-fetches threads and the Brief for the new scope. */
  setSelectedAccount: (id: AccountId | null) => Promise<void>
  /** Load the demo personas list (called in init). */
  loadDemoPersonas: () => Promise<void>
  /** Spin up a seeded demo account for a persona (mirrors addAccount, no OAuth). */
  createDemoAccount: (personaId: string) => Promise<void>
  /** Generate + inject a fresh AI-written inbound into a demo account (title-bar control). */
  injectDemoEmail: (accountId: AccountId, prompt?: string) => Promise<void>
  closeDetail: () => void
  openThreadAndSurface: (id: ThreadId) => Promise<void>
  setInboxWidth: (w: number) => void
  setSidebarWidth: (w: number) => void
  setActiveLabel: (l: string | null) => void
  /** Switch the well-known folder scope and reload threads for it. */
  setFolder: (f: WellKnownFolder | null) => Promise<void>
  /** Switch to the Snoozed view (snoozed:true listing) and reload it. */
  showSnoozed: () => Promise<void>
  refreshThreads: () => Promise<void>
  selectThread: (id: ThreadId, markRead?: boolean) => Promise<void>
  setFlags: (messageId: MessageId, flags: { isRead?: boolean; isStarred?: boolean }) => Promise<void>

  // ---- multi-select ----
  /** Click semantics for an inbox row: open (default), toggle (cmd/ctrl), or range (shift). */
  selectRow: (id: ThreadId, mod: 'open' | 'toggle' | 'range') => void
  /** Toggle a single thread's membership in the selection (keyboard `x`). */
  toggleSelect: (id: ThreadId) => void
  /** Select every currently-visible thread (caller passes the visible id list). */
  selectAll: (ids: ThreadId[]) => void
  clearSelection: () => void

  // ---- thread-granular triage (optimistic; reconciled by next changeset) ----
  /** Mark a thread read/unread optimistically + thread-granular write-back (single call). */
  markThreadRead: (id: ThreadId, isRead: boolean) => Promise<void>
  /** Star/unstar a thread optimistically + write-back. */
  starThread: (id: ThreadId, isStarred: boolean) => Promise<void>
  /** Archive a thread (removes it from the inbox view), advancing selection. Toast w/ undo. */
  archiveThread: (id: ThreadId) => Promise<void>
  /** Trash a thread, advancing selection. Toast w/ undo. */
  trashThread: (id: ThreadId) => Promise<void>
  /** Permanently delete a thread (not undoable), advancing selection. */
  deleteThread: (id: ThreadId) => Promise<void>
  /** Mark a thread as spam, advancing selection. Toast w/ undo. */
  markSpam: (id: ThreadId) => Promise<void>
  /** Move a thread out of spam back to the inbox, advancing selection. Toast w/ undo. */
  notSpam: (id: ThreadId) => Promise<void>
  /** Move a thread to a well-known folder, advancing selection. Toast w/ undo. */
  moveThread: (id: ThreadId, folder: WellKnownFolder) => Promise<void>
  /** Snooze a thread until `untilMs` (epoch ms). Optimistically removes it from the inbox. */
  snoozeThread: (id: ThreadId, untilMs: number) => Promise<void>
  /** Clear a thread's snooze (from the Snoozed view). Optimistically removes it from the list. */
  unsnoozeThread: (id: ThreadId) => Promise<void>

  // ---- bulk triage (one IPC call for the whole selection) ----
  bulkArchive: () => Promise<void>
  bulkTrash: () => Promise<void>
  bulkMarkRead: (isRead: boolean) => Promise<void>
  bulkMove: (folder: WellKnownFolder) => Promise<void>

  // ---- toasts ----
  pushToast: (t: Omit<Toast, 'id'> & { id?: string }) => void
  dismissToast: (id: string) => void
  undoToast: (id: string, undoToken: string) => Promise<void>
  setShortcuts: (on: boolean) => void
  downloadAttachment: (messageId: MessageId, attachmentId: string) => Promise<void>
  createFilter: (name: string) => Promise<void>
  // ---- AI labels (dynamic classification taxonomy) ----
  /** Load the AI label taxonomy (aiLabels:list). Called on boot + when Settings opens. */
  loadAiLabels: () => Promise<void>
  /** Create a new AI category, then refresh aiLabels + labels (sidebar/badges). */
  createAiLabel: (input: { name: string; description: string; color: string }) => Promise<void>
  /** Patch an AI category (name/description/color/sortOrder), then refresh aiLabels + labels. */
  updateAiLabel: (
    id: LabelId,
    patch: { name?: string; description?: string; color?: string; sortOrder?: number }
  ) => Promise<void>
  /** Delete an AI category, then refresh aiLabels + labels. */
  deleteAiLabel: (id: LabelId) => Promise<void>
  /** Fire-and-forget re-run of classification over existing mail (aiLabels:reclassify). */
  reclassifyMail: () => Promise<void>
  applyLabel: (messageId: MessageId, labelId: LabelId) => Promise<void>
  removeLabel: (messageId: MessageId, labelId: LabelId) => Promise<void>
  /**
   * Run a fresh search for `q` (resets pagination, opens the search view). Debouncing lives in the
   * search bar component; this is the actual round-trip. An empty/blank `q` clears the search view.
   */
  runSearch: (q: string) => Promise<void>
  /** Fetch the next page of the active search view (offset += PAGE_SIZE) for infinite scroll. */
  loadMoreSearch: () => Promise<void>
  /** Clear the search view and return to the inbox folder listing. */
  clearSearch: () => void
  /** Fetch the next page of the current folder/snoozed listing (infinite scroll). */
  loadMoreThreads: () => Promise<void>
  /** Open the thread for a search result and exit the search view back to the inbox. */
  openSearchResult: (threadId: ThreadId) => Promise<void>
  sendChat: (question: string) => Promise<void>
  clearChat: () => void
  /** ask:queryStream delta for `runId`; appended to the matching assistant turn iff it's the live run. */
  onAskChunk: (p: { runId: string; delta: string }) => void
  /** ask:queryStream terminal event; finalizes the turn (citations/usedLLM) + surfaces cited threads. */
  onAskDone: (p: { runId: string; citations: Citation[]; usedLLM: boolean; noEvidence: boolean }) => void
  // ---- Companion agent (agentic run) ----
  /**
   * Start an agentic Companion run for `goal`. No-op when blank or a run is already running/awaiting.
   * Cancels any prior run best-effort, seeds a fresh agentRun, and kicks off 'agent:run'.
   */
  runAgent: (goal: string, threadId?: ThreadId) => Promise<void>
  /** 'agent:event' handler — reduces a streamed AgentEvent into agentRun (stale-run guarded). */
  onAgentEvent: (p: { runId: string; event: AgentEvent }) => void
  /**
   * Dispatch an interactive UI-DSL action (from a button_row, email_card, or checklist bulk control)
   * onto the existing triage/compose store actions. A click is just an approved action; nothing
   * mutates without going through the same paths the user already uses elsewhere.
   */
  dispatchUiAction: (action: UiAction) => void
  /**
   * Batch-unsubscribe the given messages via the main process (RFC 8058 one-click is auto-submitted;
   * link/mailto opt-outs are opened for the user to finish). Summarizes the outcome in a toast.
   */
  unsubscribeMessages: (messageIds: MessageId[]) => Promise<void>
  /**
   * Answer the agent's pending clarifying question (ask_user): marks the ask step answered, flips the
   * run back to 'running', and resumes the SAME run via agent:answer (preserving context).
   */
  answerAgentAsk: (askId: string, text: string) => void
  /**
   * Resolve an awaiting proposal step. When approved, executes it renderer-side via the existing
   * triage/compose actions (never auto-sends), then acks the agent with a short resultSummary.
   */
  approveAction: (actionId: string, approved: boolean) => Promise<void>
  /** Cancel the live agent run (best-effort) and clear the run id. */
  cancelAgent: () => void
  /**
   * AI-decompose a thread into TL;DR / key points / asks / deadlines / a suggested reply. Cached:
   * a no-op when a breakdown is already present for `threadId`. Sets an error when no cloud model.
   */
  decomposeEmail: (threadId: ThreadId) => Promise<void>
  /** Reset the agent workspace back to its empty state ("New task"). */
  resetAgent: () => void
  // ---- Companion sessions (persisted; survive restarts) ----
  /** Load the persisted sessions + groups (sessions:list). Called on boot + on 'sessions:updated'. */
  loadSessions: () => Promise<void>
  /**
   * Open a persisted session: set activeSessionId, fetch it (sessions:get), and rebuild its transcript
   * into agentRun (via reduceAgentEvents) so its history renders. No-op-safe when the row is missing.
   */
  selectSession: (id: string) => Promise<void>
  /**
   * Start a fresh blank session in the workspace: clear activeSessionId + reset the agent. The actual
   * persisted row is created lazily when the first run starts (runAgent).
   */
  newSession: () => void
  /** Rename a session (sessions:rename), then refresh the list. */
  renameSession: (id: string, title: string) => Promise<void>
  /** Delete a session (sessions:delete); if it was active, fall back to a blank workspace. */
  deleteSession: (id: string) => Promise<void>
  /** Move a session into a group (or ungroup with null) (sessions:move), then refresh the list. */
  moveSession: (id: string, groupId: string | null) => Promise<void>
  /** Create a manual session group (sessionGroups:create), then refresh the list. */
  createGroup: (name: string) => Promise<void>
  /** Rename a session group (sessionGroups:rename), then refresh the list. */
  renameGroup: (id: string, name: string) => Promise<void>
  /** Delete a session group (sessionGroups:delete; its sessions become ungrouped), then refresh. */
  deleteGroup: (id: string) => Promise<void>
  /** 'sessions:updated' handler — re-read the list, and re-read the open session if its id matches. */
  onSessionsUpdated: (p: { id: string }) => void
  /**
   * Switch between Mail and Companion and lazily load the shared Brief for Companion's home.
   */
  setTab: (t: Tab) => void
  /**
   * Compatibility shim retained for existing callers that reveal Mail after opening a thread.
   */
  setBriefMode: (on: boolean) => void
  /** Fetch the shared Brief; its grounded fallback remains available without a model. */
  loadBrief: (opts?: { localOnly?: boolean }) => Promise<void>
  /** Dismiss an item from the brief: removed optimistically, then suppressed until a newer message arrives on the thread. */
  dismissBriefItem: (item: BriefItem) => Promise<void>
  /** Undo a prior dismissal so the thread can resurface in the brief. */
  undismissBriefItem: (item: BriefItem) => Promise<void>
  loadNudges: () => Promise<void>
  refreshNudges: () => Promise<void>
  dismissNudge: (id: string) => Promise<void>
  loadReminders: () => Promise<void>
  createReminder: (title: string, dueAt: number) => Promise<void>
  /** Mark a reminder complete; optimistically flips its status to 'done'. */
  completeReminder: (id: string) => Promise<void>
  /** Reschedule a reminder to fire again at `untilMs`; optimistically updates its due/status. */
  snoozeReminder: (id: string, untilMs: number) => Promise<void>
  refreshAiStatus: () => Promise<void>
  /** Load the settings view (settings:get) and apply the theme. Called on boot + when the panel opens. */
  loadSettings: () => Promise<void>
  /**
   * Persist a settings patch (settings:set), optimistically updating the local view and re-applying
   * the theme. Surfaces a toast and reverts on error. quietHours must be sent WHOLE.
   */
  saveSettings: (patch: SettingsPatch) => Promise<void>
  /** Set (or clear, with null) a per-account signature (settings:setSignature) + mirror onto accounts. */
  setSignature: (accountId: AccountId, signature: string | null) => Promise<void>
  /** BYOK: write (or clear, when key is empty) a cloud provider's API key. Refreshes aiStatus. */
  setAiKey: (provider: 'anthropic' | 'openai', key: string) => Promise<void>
  /**
   * Refresh the list of installed Ollama models for the per-role model picker. Backed by
   * 'ai:listOllamaModels'; populates ollamaModels (empty list when Ollama is unreachable).
   */
  fetchOllamaModels: () => Promise<void>
  // ---- AI draft reply (streaming) ----
  /**
   * Open the composer as a reply to the given thread (if not already) and stream an AI-suggested
   * body into it via ai:draftReply. Editable before send. `instruction` is an optional one-liner.
   */
  draftReply: (threadId: ThreadId, instruction?: string) => Promise<void>
  /**
   * Mine recent senders/recipients for autocomplete (contacts:search). Thin invoke; returns [] on an
   * empty/blank query or any error. `accountIds` narrows the scope; the limit is fixed at 8.
   */
  searchContacts: (query: string, accountIds?: AccountId[]) => Promise<ContactSuggestion[]>
  /**
   * AI compose assist for ANY open compose: generate a fresh body (from `instruction`) or rewrite the
   * current body (improve/shorten/formal/friendly/grammar). Snapshots+clears the body then streams the
   * result in via ai:composeAssist (reusing ai:chunk/ai:done). No-op when the composer is closed.
   */
  composeAssist: (kind: ComposeAssistKind, instruction?: string) => Promise<void>
  /** ai:draftReply / ai:composeAssist delta for `runId`; appended to the open compose body iff live. */
  onAiChunk: (p: { runId: string; delta: string }) => void
  /** ai:draftReply / ai:composeAssist terminal event; clears the matching streaming flag for the run. */
  onAiDone: (p: { runId: string; text: string }) => void
  // ---- inline auto-draft reply ----
  /**
   * Entry point on selectThread: when enabled (settings.autoSuggestReplies), the active folder is the
   * inbox, the thread hasn't been handled this session, and its latest message is INBOUND, classify
   * (ai:replyNeeded) and — if a reply is warranted — kick off the streamed auto-draft (ai:autoDraftReply).
   */
  maybeAutoReply: (threadId: ThreadId) => Promise<void>
  /** autoreply:chunk delta for `runId`; appended to the auto-draft card text iff live. */
  onAutoReplyChunk: (p: { runId: string; delta: string }) => void
  /** autoreply:done terminal event; flips the auto-draft card to 'ready' with the final text. */
  onAutoReplyDone: (p: { runId: string; text: string }) => void
  /** Patch the editable auto-draft card body (no-op when no card is present). */
  setAutoReplyText: (text: string) => void
  /** Send the auto-draft as a reply to the open thread (mail:send), then refresh + clear the card. */
  sendAutoReply: () => Promise<void>
  /** Hand the auto-draft text off to the full composer (skipping signature re-insertion) + clear the card. */
  openAutoReplyInComposer: () => void
  /** Dismiss the auto-draft card (cancelling any live run); the thread stays handled so it won't redraft. */
  dismissAutoReply: () => void
  // ---- compose ----
  /** Open the composer for a new message (mode='new') or with a reply/forward/draft prefill. */
  openCompose: (mode: DraftMode, prefill?: ComposePrefill) => void
  /** Open an existing draft by id (loads via mail:getDraft) into the composer. */
  openDraft: (id: string) => Promise<void>
  /** Patch the active compose form (no-op when the composer is closed). */
  updateCompose: (patch: Partial<ComposeState>) => void
  /** Close the composer without saving/deleting. */
  closeCompose: () => void
  /**
   * Restore a full in-progress compose directly from a handoff snapshot (bypasses the new-window
   * guard so it always renders inline in whichever window receives the 'compose:hydrate' event).
   */
  hydrateCompose: (state: ComposeHandoff) => void
  /** Pop the current inline composer out into a detached window (compose:popOut), then clear it here. */
  popOutCompose: () => Promise<void>
  /** Hand the current (detached-window) draft back to the main window inline, then close this window. */
  popInCompose: () => Promise<void>
  /** Persist the current compose form via mail:saveDraft; returns the saved draft id. */
  saveDraft: () => Promise<string | null>
  /** Queue the current compose form via mail:send, then close + refresh. */
  send: () => Promise<void>
  /** Delete the active (or given) draft and close the composer if it was open. */
  discardDraft: (id?: string) => Promise<void>
  /** Reload the drafts list for the Drafts folder view. */
  loadDrafts: () => Promise<void>
  onChangeset: (cs?: ChangeSet) => void
  onNudge: (n: Nudge) => void
  onSyncStatus: (s: SyncStatus) => void
  /** 'ai:modelProgress' handler — drives the first-run model-download banner. */
  onModelProgress: (p: {
    phase: 'downloading' | 'ready' | 'fallback'
    loaded?: number
    total?: number
    pct?: number
  }) => void
  /** User dismissed the first-run model-download banner (hide + suppress for the session). */
  dismissModelDownload: () => void
  /** DEV-ONLY: adopt a pushed 'dev:status' snapshot (or seed result). No-op in prod (never fires). */
  onDevStatus: (s: DevStatusSnapshot) => void
  /** DEV-ONLY: open/close the title-bar dev background-process dropdown. */
  setDevPanel: (open: boolean) => void
  /** DEV-ONLY: adopt an LLM-call snapshot (seed result or 'dev:llmCall' event). No-op in prod. */
  onLlmCalls: (s: LlmCallSnapshot) => void
  /** Manually trigger an update check (Settings button); results surface via toast. */
  checkForUpdates: () => Promise<void>
}

export const INBOX_MIN_WIDTH = 320
export const INBOX_MAX_WIDTH = 720
const INBOX_WIDTH_KEY = 'ui.inboxWidth'

export const SIDEBAR_MIN_WIDTH = 220
export const SIDEBAR_MAX_WIDTH = 480
const SIDEBAR_WIDTH_KEY = 'ui.sidebarWidth'

function loadInboxWidth(): number {
  try {
    const v = Number(localStorage.getItem(INBOX_WIDTH_KEY))
    if (Number.isFinite(v) && v >= INBOX_MIN_WIDTH && v <= INBOX_MAX_WIDTH) return v
  } catch {
    /* ignore */
  }
  return 420
}

function loadSidebarWidth(): number {
  try {
    const v = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
    if (Number.isFinite(v) && v >= SIDEBAR_MIN_WIDTH && v <= SIDEBAR_MAX_WIDTH) return v
  } catch {
    /* ignore */
  }
  return 290
}

export const useStore = create<AppState>((set, get) => ({
  ready: false,
  accounts: [],
  labels: [],
  aiLabels: [],
  threads: [],
  activeFolder: 'inbox',
  snoozedView: false,
  activeLabel: null,
  selectedThreadId: null,
  selected: new Set<ThreadId>(),
  selectionAnchor: null,
  detail: null,
  toasts: [],
  shortcutsOpen: false,
  syncStatuses: [],
  aiStatus: null,
  ollamaModels: [],
  modelDownload: EMPTY_MODEL_DOWNLOAD,
  devStatus: null,
  devPanelOpen: false,
  llmCalls: [],
  settings: null,
  settingsBusy: false,
  nudges: [],
  reminders: [],
  search: EMPTY_SEARCH,
  threadsLoadingMore: false,
  threadsHasMore: true,
  ask: null,
  asking: false,
  brief: null,
  briefLoading: false,
  tab: 'list',
  briefMode: false,
  briefAiAvailable: true,
  chat: [],
  chatAsking: false,
  askRunId: null,
  agentRun: null,
  agentRunId: null,
  sessions: [],
  sessionGroups: [],
  activeSessionId: null,
  decompositions: {},
  draftRunId: null,
  draftingReply: false,
  autoReply: null,
  handledAutoReply: new Set<ThreadId>(),
  composeAssistRunId: null,
  composeAssisting: false,
  composeAssistKind: null,
  companionOpen: true,
  companionFull: false,
  sidebarOpen: false,
  cmdkOpen: false,
  settingsOpen: false,
  nudgesOpen: false,
  addingAccount: null,
  accountError: null,
  selectedAccountId: null,
  demoPersonas: [],
  creatingDemo: null,
  injectingDemo: false,
  surfaced: [],
  inboxWidth: loadInboxWidth(),
  sidebarWidth: loadSidebarWidth(),
  compose: null,
  composeBusy: false,
  composeError: null,
  drafts: [],

  async init() {
    const [accounts, labels, syncStatuses] = await Promise.all([
      invoke('mail:listAccounts', {}),
      invoke('mail:listLabels', {}),
      // Seed current sync status so a dead-token account's reconnect banner shows on launch, rather
      // than waiting for the next (heavily backed-off) sync to re-emit 'sync:status'.
      invoke('mail:syncStatus', {})
    ])
    set({ accounts, labels, syncStatuses, ready: true })
    await get().refreshThreads()
    await Promise.all([
      get().loadNudges(),
      get().refreshAiStatus(),
      get().loadReminders(),
      get().loadSettings(),
      get().loadAiLabels(),
      get().loadSessions(),
      get().loadDemoPersonas(),
      // Keep the drafts list warm app-wide (not just in the Drafts folder) so the reading pane can
      // surface a thread's pending reply draft.
      get().loadDrafts()
    ])
    // Details is open by default: preview the most recent thread (without marking it read).
    const first = get().threads[0]
    if (first) await get().selectThread(first.id, false)
    // DEV-ONLY: seed the background-process status menu once. Stripped from packaged builds; live
    // updates thereafter arrive via the 'dev:status' event (subscribed in App.tsx).
    if (import.meta.env.DEV) {
      invoke('dev:getStatus', {}).then(get().onDevStatus).catch(() => {})
      invoke('dev:getLlmCalls', {}).then(get().onLlmCalls).catch(() => {})
    }
  },

  setCompanion(on) {
    // Companion is no longer a floating panel — it's the 'companion' tab. Route the toggle to the tab
    // model: opening shows the Companion tab; closing returns to the inbox 'list' tab.
    get().setTab(on ? 'companion' : 'list')
  },
  setCompanionFull() {
    // Dead shim: the old full-screen-companion toggle. Companion is a full tab now, so there is nothing
    // to expand/collapse. Kept callable (CompanionPane "reveal the inbox" calls setCompanionFull(false)
    // alongside setBriefMode(false), which already does the revealing) so existing code never crashes.
  },
  setSidebar(on) {
    set({ sidebarOpen: on })
  },
  setCmdk(on) {
    set({ cmdkOpen: on })
  },
  setSettings(on) {
    if (on) {
      void get().loadSettings()
      void get().loadAiLabels()
    }
    set({ settingsOpen: on, sidebarOpen: false })
  },
  setNudges(on) {
    if (on) void get().loadNudges()
    set({ nudgesOpen: on, sidebarOpen: false })
  },

  async addAccount(provider) {
    if (get().addingAccount) return
    set({ addingAccount: provider, accountError: null })
    try {
      await invoke('accounts:add', { provider })
      const [accounts, labels] = await Promise.all([
        invoke('mail:listAccounts', {}),
        invoke('mail:listLabels', {})
      ])
      set({ accounts, labels })
      await get().refreshThreads()
      const first = get().threads[0]
      if (first && !get().selectedThreadId) await get().selectThread(first.id, false)
    } catch (e) {
      set({ accountError: e instanceof Error ? e.message : String(e) })
    } finally {
      set({ addingAccount: null })
    }
  },

  async reconnectAccount(accountId) {
    if (get().addingAccount) return
    // Reuse the add-in-flight flag so the Accounts UI disables its buttons during the consent flow.
    set({ addingAccount: 'google', accountError: null })
    try {
      await invoke('accounts:reauth', { accountId })
      // Re-read the persisted status as part of the completed round trip as well as listening for
      // sync:status events. This makes the banner deterministic even if its live recovery event was
      // emitted while the OAuth IPC request was still resolving.
      const [accounts, syncStatuses] = await Promise.all([
        invoke('mail:listAccounts', {}),
        invoke('mail:syncStatus', {})
      ])
      set({ accounts, syncStatuses })
      await get().refreshThreads()
    } catch (e) {
      set({ accountError: e instanceof Error ? e.message : String(e) })
    } finally {
      set({ addingAccount: null })
    }
  },

  async removeAccount(accountId) {
    set({ accountError: null })
    try {
      await invoke('accounts:remove', { accountId })
      const [accounts, labels] = await Promise.all([
        invoke('mail:listAccounts', {}),
        invoke('mail:listLabels', {})
      ])
      set({ accounts, labels })
      // If the open thread belonged to the removed account it's gone after cascade.
      set({ detail: null, selectedThreadId: null })
      await get().refreshThreads()
    } catch (e) {
      set({ accountError: e instanceof Error ? e.message : String(e) })
    }
  },

  async loadDemoPersonas() {
    try {
      const demoPersonas = await invoke('demo:listPersonas', {})
      set({ demoPersonas })
    } catch {
      // Non-fatal: the demo option just won't render its chooser.
    }
  },

  async createDemoAccount(personaId) {
    if (get().creatingDemo) return
    set({ creatingDemo: personaId, accountError: null })
    try {
      await invoke('demo:create', { personaId })
      const [accounts, labels] = await Promise.all([
        invoke('mail:listAccounts', {}),
        invoke('mail:listLabels', {})
      ])
      set({ accounts, labels })
      await get().refreshThreads()
      const first = get().threads[0]
      if (first && !get().selectedThreadId) await get().selectThread(first.id, false)
    } catch (e) {
      set({ accountError: e instanceof Error ? e.message : String(e) })
    } finally {
      set({ creatingDemo: null })
    }
  },

  async injectDemoEmail(accountId, prompt) {
    if (get().injectingDemo) return
    set({ injectingDemo: true })
    try {
      // The new mail arrives via the normal 'sync:changeset' event → onChangeset refreshes the inbox.
      await invoke('demo:injectEmail', { accountId, prompt })
    } catch (e) {
      get().pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      set({ injectingDemo: false })
    }
  },

  closeDetail() {
    set({ detail: null, selectedThreadId: null })
  },
  async openThreadAndSurface(id) {
    set({ surfaced: [id] })
    await get().selectThread(id)
  },

  setInboxWidth(w) {
    const clamped = Math.max(INBOX_MIN_WIDTH, Math.min(INBOX_MAX_WIDTH, Math.round(w)))
    set({ inboxWidth: clamped })
    try {
      localStorage.setItem(INBOX_WIDTH_KEY, String(clamped))
    } catch {
      /* ignore */
    }
  },

  setSidebarWidth(w) {
    const clamped = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(w)))
    set({ sidebarWidth: clamped })
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped))
    } catch {
      /* ignore */
    }
  },

  setActiveLabel(activeLabel) {
    set({ activeLabel })
  },

  async setFolder(folder) {
    set({
      activeFolder: folder,
      activeLabel: null,
      snoozedView: false,
      search: { ...EMPTY_SEARCH, runId: get().search.runId + 1 }
    })
    if (folder === 'drafts') {
      // Drafts folder shows compose drafts (mail:listDrafts), not synced threads.
      await get().loadDrafts()
      set({ detail: null, selectedThreadId: null })
      return
    }
    await get().refreshThreads()
    // Preview the first thread of the newly-selected folder without marking it read.
    const first = get().threads[0]
    if (first) await get().selectThread(first.id, false)
    else set({ detail: null, selectedThreadId: null })
  },

  async setSelectedAccount(id) {
    set({ selectedAccountId: id })
    await get().refreshThreads()
    const first = get().threads[0]
    if (first) await get().selectThread(first.id, false)
    else set({ detail: null, selectedThreadId: null })
    if (get().tab === 'companion') void get().loadBrief()
  },

  async refreshThreads() {
    // First page; pagination resets. `threadsHasMore` is true iff the page came back full.
    if (get().snoozedView) {
      const threads = await invoke('mail:listThreads', {
        limit: PAGE_SIZE,
        offset: 0,
        snoozed: true,
        ...acctScope(get().selectedAccountId)
      })
      set({ threads, threadsHasMore: threads.length >= PAGE_SIZE, threadsLoadingMore: false })
      return
    }
    const folder = get().activeFolder
    const threads = await invoke('mail:listThreads', {
      limit: PAGE_SIZE,
      offset: 0,
      ...(folder ? { folder } : {}),
      ...acctScope(get().selectedAccountId)
    })
    set({ threads, threadsHasMore: threads.length >= PAGE_SIZE, threadsLoadingMore: false })
  },

  async loadMoreThreads() {
    const s = get()
    if (s.threadsLoadingMore || !s.threadsHasMore) return
    // Drafts folder is not a thread listing; nothing to page.
    if (!s.snoozedView && s.activeFolder === 'drafts') return
    set({ threadsLoadingMore: true })
    const offset = s.threads.length
    try {
      const page = s.snoozedView
        ? await invoke('mail:listThreads', {
            limit: PAGE_SIZE,
            offset,
            snoozed: true,
            ...acctScope(get().selectedAccountId)
          })
        : await invoke('mail:listThreads', {
            limit: PAGE_SIZE,
            offset,
            ...(s.activeFolder ? { folder: s.activeFolder } : {}),
            ...acctScope(get().selectedAccountId)
          })
      // Append, de-duping against optimistic patches / overlaps with the prior page.
      const seen = new Set(get().threads.map((t) => t.id))
      const fresh = page.filter((t) => !seen.has(t.id))
      set({
        threads: [...get().threads, ...fresh],
        threadsHasMore: page.length >= PAGE_SIZE,
        threadsLoadingMore: false
      })
    } catch (e) {
      set({ threadsLoadingMore: false })
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  async showSnoozed() {
    set({ snoozedView: true, activeLabel: null })
    await get().refreshThreads()
    const first = get().threads[0]
    if (first) await get().selectThread(first.id, false)
    else set({ detail: null, selectedThreadId: null })
  },

  async selectThread(id, markRead = true) {
    set({ selectedThreadId: id })
    const detail = await invoke('mail:getThread', { threadId: id })
    // Guard against a race where the user moved on before this resolved.
    if (get().selectedThreadId !== id) return
    set({ detail })
    // Fire-and-forget: classify + auto-draft a reply for this inbound thread (gated inside).
    void get().maybeAutoReply(id)
    if (markRead && detail.thread.unreadCount > 0) {
      // Single thread-granular call (not a per-message loop). Optimistically zero the unread
      // count + flip message flags so the row + reading pane settle immediately.
      patchThread(set, get, id, (t) => ({ ...t, unreadCount: 0 }))
      set((s) =>
        s.detail && s.detail.thread.id === id
          ? { detail: { ...s.detail, messages: s.detail.messages.map((m) => ({ ...m, isRead: true })) } }
          : {}
      )
      void invoke('mail:markThreadRead', { threadId: id, isRead: true }).catch((e) =>
        get().pushToast({ level: 'error', message: errMsg(e) })
      )
    }
  },

  async setFlags(messageId, flags) {
    // Optimistically flip the message flag in the open detail (no full refetch).
    set((s) =>
      s.detail
        ? {
            detail: {
              ...s.detail,
              messages: s.detail.messages.map((m) =>
                m.id === messageId ? { ...m, ...flags } : m
              )
            }
          }
        : {}
    )
    // Mirror the unread aggregate onto the thread row (star has no row-level field to mirror).
    const tid = get().detail?.thread.id
    if (tid && flags.isRead !== undefined) {
      const msgs = get().detail?.messages ?? []
      patchThread(set, get, tid, (t) => ({ ...t, unreadCount: msgs.filter((m) => !m.isRead).length }))
    }
    void invoke('mail:setFlags', { messageId, ...flags }).catch((e) =>
      get().pushToast({ level: 'error', message: errMsg(e) })
    )
  },

  // ---- multi-select ----
  selectRow(id, mod) {
    if (mod === 'toggle') {
      const next = new Set(get().selected)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      set({ selected: next, selectionAnchor: id })
      return
    }
    if (mod === 'range') {
      const anchor = get().selectionAnchor ?? get().selectedThreadId ?? id
      const vis = get().threads
      const a = vis.findIndex((t) => t.id === anchor)
      const b = vis.findIndex((t) => t.id === id)
      if (a === -1 || b === -1) {
        const next = new Set(get().selected)
        next.add(id)
        set({ selected: next })
        return
      }
      const [lo, hi] = a <= b ? [a, b] : [b, a]
      const next = new Set(get().selected)
      for (let i = lo; i <= hi; i++) next.add(vis[i].id)
      set({ selected: next })
      return
    }
    // 'open': clear any multi-select and open the thread.
    set({ selected: new Set<ThreadId>(), selectionAnchor: id })
    void get().selectThread(id)
  },

  toggleSelect(id) {
    const next = new Set(get().selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    set({ selected: next, selectionAnchor: id })
  },

  selectAll(ids) {
    set({ selected: new Set(ids) })
  },

  clearSelection() {
    set({ selected: new Set<ThreadId>(), selectionAnchor: null })
  },

  // ---- thread-granular triage ----
  async markThreadRead(id, isRead) {
    patchThread(set, get, id, (t) => ({ ...t, unreadCount: isRead ? 0 : Math.max(1, t.unreadCount) }))
    set((s) =>
      s.detail && s.detail.thread.id === id
        ? { detail: { ...s.detail, messages: s.detail.messages.map((m) => ({ ...m, isRead })) } }
        : {}
    )
    void invoke('mail:markThreadRead', { threadId: id, isRead }).catch((e) =>
      get().pushToast({ level: 'error', message: errMsg(e) })
    )
  },

  async starThread(id, isStarred) {
    set((s) =>
      s.detail && s.detail.thread.id === id
        ? { detail: { ...s.detail, messages: s.detail.messages.map((m) => ({ ...m, isStarred })) } }
        : {}
    )
    void invoke('mail:starThread', { threadId: id, isStarred }).catch((e) =>
      get().pushToast({ level: 'error', message: errMsg(e) })
    )
  },

  async archiveThread(id) {
    // Optimistically drop the row; reconcile on next changeset.
    removeThreadAndAdvance(set, get, id)
    try {
      const { undoToken } = await invoke('mail:archiveThread', { threadId: id })
      get().pushToast({ level: 'success', message: 'Archived', undoToken })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async trashThread(id) {
    removeThreadAndAdvance(set, get, id)
    try {
      const { undoToken } = await invoke('mail:trashThread', { threadId: id })
      get().pushToast({ level: 'success', message: 'Moved to Trash', undoToken })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async deleteThread(id) {
    // Permanent delete — no undoToken (not undoable).
    removeThreadAndAdvance(set, get, id)
    try {
      await invoke('mail:deleteThread', { threadId: id })
      get().pushToast({ level: 'success', message: 'Deleted' })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async markSpam(id) {
    removeThreadAndAdvance(set, get, id)
    try {
      const { undoToken } = await invoke('mail:markSpam', { threadId: id })
      get().pushToast({ level: 'success', message: 'Marked as spam', undoToken })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async notSpam(id) {
    removeThreadAndAdvance(set, get, id)
    try {
      const { undoToken } = await invoke('mail:notSpam', { threadId: id })
      get().pushToast({ level: 'success', message: 'Not spam', undoToken })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async moveThread(id, folder) {
    removeThreadAndAdvance(set, get, id)
    try {
      const { undoToken } = await invoke('mail:moveThread', { threadId: id, folder })
      get().pushToast({ level: 'success', message: `Moved to ${folder}`, undoToken })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async snoozeThread(id, untilMs) {
    // Optimistically drop the row (it leaves the inbox until the window passes); reconcile on the
    // changeset the handler emits.
    removeThreadAndAdvance(set, get, id)
    try {
      await invoke('mail:snoozeThread', { threadId: id, untilMs })
      get().pushToast({ level: 'success', message: `Snoozed until ${fmtWhen(untilMs)}` })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async unsnoozeThread(id) {
    // In the Snoozed view this drops the row immediately; the changeset re-adds it to the inbox.
    removeThreadAndAdvance(set, get, id)
    try {
      await invoke('mail:unsnooze', { threadId: id })
      get().pushToast({ level: 'success', message: 'Back in Inbox' })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  // ---- bulk triage ----
  async bulkArchive() {
    const ids = [...get().selected]
    if (ids.length === 0) return
    set({ threads: get().threads.filter((t) => !get().selected.has(t.id)) })
    get().clearSelection()
    try {
      const { undoToken } = await invoke('mail:bulkTriage', { op: 'archive', threadIds: ids })
      get().pushToast({
        level: 'success',
        message: `Archived ${ids.length}`,
        ...(undoToken ? { undoToken } : {})
      })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async bulkTrash() {
    const ids = [...get().selected]
    if (ids.length === 0) return
    set({ threads: get().threads.filter((t) => !get().selected.has(t.id)) })
    get().clearSelection()
    try {
      const { undoToken } = await invoke('mail:bulkTriage', { op: 'trash', threadIds: ids })
      get().pushToast({
        level: 'success',
        message: `Trashed ${ids.length}`,
        ...(undoToken ? { undoToken } : {})
      })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async bulkMarkRead(isRead) {
    const ids = [...get().selected]
    if (ids.length === 0) return
    const sel = get().selected
    set({
      threads: get().threads.map((t) =>
        sel.has(t.id) ? { ...t, unreadCount: isRead ? 0 : Math.max(1, t.unreadCount) } : t
      )
    })
    get().clearSelection()
    try {
      await invoke('mail:bulkTriage', { op: 'markRead', threadIds: ids, isRead })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  async bulkMove(folder) {
    const ids = [...get().selected]
    if (ids.length === 0) return
    set({ threads: get().threads.filter((t) => !get().selected.has(t.id)) })
    get().clearSelection()
    try {
      const { undoToken } = await invoke('mail:bulkTriage', { op: 'move', threadIds: ids, folder })
      get().pushToast({
        level: 'success',
        message: `Moved ${ids.length} to ${folder}`,
        ...(undoToken ? { undoToken } : {})
      })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().refreshThreads()
    }
  },

  // ---- toasts ----
  pushToast(t) {
    const toast: Toast = { id: t.id ?? crypto.randomUUID(), level: t.level, message: t.message, ...(t.undoToken ? { undoToken: t.undoToken } : {}), ...(t.onUndo ? { onUndo: t.onUndo } : {}) }
    set((s) => ({ toasts: [...s.toasts, toast] }))
  },

  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },

  async undoToast(id, undoToken) {
    get().dismissToast(id)
    try {
      const res = await invoke('mail:undo', { undoToken })
      if (res.ok) {
        // The restore mutated folders on the main side; pull the canonical list back.
        await get().refreshThreads()
      } else {
        get().pushToast({ level: 'info', message: 'Undo expired' })
      }
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  setShortcuts(on) {
    set({ shortcutsOpen: on })
  },

  async downloadAttachment(messageId, attachmentId) {
    const { filename, mimeType, data } = await invoke('mail:getAttachment', {
      messageId,
      attachmentId
    })
    // Decode base64 -> Blob and trigger an anchor download (no remote fetch involved).
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const blob = new Blob([bytes], { type: mimeType || 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = filename || 'attachment'
      document.body.appendChild(a)
      a.click()
      a.remove()
    } finally {
      // Defer revoke so the download can start before the URL is invalidated.
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    }
  },

  async createFilter(name) {
    await invoke('labels:create', { name })
    const labels = await invoke('mail:listLabels', {})
    set({ labels })
  },

  // ---- AI labels ----
  async loadAiLabels() {
    const aiLabels = await invoke('aiLabels:list', {})
    set({ aiLabels })
  },

  async createAiLabel(input) {
    await invoke('aiLabels:create', input)
    // Refresh both the AI taxonomy (Settings) and the full label list (sidebar group + badge colors).
    const [aiLabels, labels] = await Promise.all([
      invoke('aiLabels:list', {}),
      invoke('mail:listLabels', {})
    ])
    set({ aiLabels, labels })
  },

  async updateAiLabel(id, patch) {
    await invoke('aiLabels:update', { id, ...patch })
    const [aiLabels, labels] = await Promise.all([
      invoke('aiLabels:list', {}),
      invoke('mail:listLabels', {})
    ])
    set({ aiLabels, labels })
  },

  async deleteAiLabel(id) {
    await invoke('aiLabels:delete', { id })
    const [aiLabels, labels] = await Promise.all([
      invoke('aiLabels:list', {}),
      invoke('mail:listLabels', {})
    ])
    set({ aiLabels, labels })
  },

  async reclassifyMail() {
    // Fire-and-forget: re-classification runs on the main side; progress arrives via 'labels:assigned'.
    await invoke('aiLabels:reclassify', {})
    get().pushToast({ level: 'info', message: 'Re-labeling your mail…' })
  },

  async applyLabel(messageId, labelId) {
    await invoke('mail:assignLabel', { messageId, labelId })
    const sel = get().selectedThreadId
    if (sel) {
      const detail = await invoke('mail:getThread', { threadId: sel })
      // Guard against a race where the user moved on before this resolved.
      if (get().selectedThreadId === sel) set({ detail })
    }
    void get().refreshThreads()
  },

  async removeLabel(messageId, labelId) {
    await invoke('mail:removeLabel', { messageId, labelId })
    const sel = get().selectedThreadId
    if (sel) {
      const detail = await invoke('mail:getThread', { threadId: sel })
      // Guard against a race where the user moved on before this resolved.
      if (get().selectedThreadId === sel) set({ detail })
    }
    void get().refreshThreads()
  },

  async runSearch(q) {
    const query = q
    if (!query.trim()) {
      // Blank query: collapse the search view back to the inbox listing.
      set({ search: { ...EMPTY_SEARCH, runId: get().search.runId + 1 } })
      return
    }
    const runId = get().search.runId + 1
    set({
      search: {
        ...get().search,
        active: true,
        query,
        offset: 0,
        loading: true,
        loadingMore: false,
        runId
      }
    })
    try {
      const res = await invoke('search:query', { query, limit: PAGE_SIZE, offset: 0 })
      // Discard if a newer search/clear superseded this one.
      if (get().search.runId !== runId) return
      set({
        search: {
          ...get().search,
          active: true,
          query,
          items: res.items,
          total: res.total,
          filters: res.filters,
          text: res.text,
          pureFilter: res.pureFilter,
          offset: 0,
          hasMore: res.items.length >= PAGE_SIZE && res.items.length < res.total,
          loading: false,
          loadingMore: false
        }
      })
    } catch (e) {
      if (get().search.runId !== runId) return
      set({ search: { ...get().search, loading: false, loadingMore: false } })
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  async loadMoreSearch() {
    const s = get().search
    if (!s.active || s.loading || s.loadingMore || !s.hasMore) return
    const runId = s.runId
    const offset = s.items.length
    set({ search: { ...get().search, loadingMore: true } })
    try {
      const res = await invoke('search:query', { query: s.query, limit: PAGE_SIZE, offset })
      if (get().search.runId !== runId) return
      const cur = get().search
      const seen = new Set(cur.items.map((i) => i.message.id))
      const fresh = res.items.filter((i) => !seen.has(i.message.id))
      const items = [...cur.items, ...fresh]
      set({
        search: {
          ...cur,
          items,
          // total can grow on the text path (candidate window); keep the larger.
          total: Math.max(cur.total, res.total),
          offset,
          hasMore: res.items.length >= PAGE_SIZE && items.length < Math.max(cur.total, res.total),
          loadingMore: false
        }
      })
    } catch (e) {
      if (get().search.runId !== runId) return
      set({ search: { ...get().search, loadingMore: false } })
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  clearSearch() {
    set({ search: { ...EMPTY_SEARCH, runId: get().search.runId + 1 } })
  },

  async openSearchResult(threadId) {
    // Leave the search view, return to the inbox, and open + surface the thread.
    set({ search: { ...EMPTY_SEARCH, runId: get().search.runId + 1 } })
    await get().openThreadAndSurface(threadId)
  },

  async sendChat(question) {
    const q = question.trim()
    if (!q || get().chatAsking) return
    // Supersede any in-flight ask run server-side so it stops consuming tokens (belt-and-suspenders:
    // chatAsking already gates re-entry, but a prior run may still be settling).
    const prevAsk = get().askRunId
    if (prevAsk) void invoke('ai:cancel', { runId: prevAsk }).catch(() => {})
    const userTurn: ChatTurn = { id: crypto.randomUUID(), role: 'user', content: q }
    const pendingId = crypto.randomUUID()
    // Start the streaming run. The assistant turn is created up front (pending), then ask:chunk
    // deltas append into it (keyed by runId) and ask:done finalizes it. We tag the turn with its
    // runId so onAskChunk/onAskDone can target it and the stale-run guard works.
    const pendingTurn: ChatTurn = { id: pendingId, role: 'assistant', content: '', pending: true }
    set((s) => ({ chat: [...s.chat, userTurn, pendingTurn], chatAsking: true }))
    try {
      const { runId } = await invoke('ask:queryStream', {
        question: q,
        ...acctScope(get().selectedAccountId)
      })
      set((s) => ({
        askRunId: runId,
        chat: s.chat.map((t) => (t.id === pendingId ? { ...t, runId } : t))
      }))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      set((s) => ({
        chatAsking: false,
        chat: s.chat.map((t) =>
          t.id === pendingId ? { ...t, content: `Error: ${msg}`, pending: false } : t
        )
      }))
    }
  },

  onAskChunk({ runId, delta }) {
    // Stale-run guard: only the most-recently-started run streams into its turn.
    if (runId !== get().askRunId) return
    set((s) => ({
      chat: s.chat.map((t) =>
        t.runId === runId ? { ...t, content: t.content + delta, pending: false } : t
      )
    }))
  },

  onAskDone({ runId, citations, usedLLM }) {
    if (runId !== get().askRunId) return
    set((s) => ({
      chatAsking: false,
      askRunId: null,
      surfaced: [...new Set(citations.map((c) => c.threadId))],
      chat: s.chat.map((t) =>
        t.runId === runId ? { ...t, pending: false, usedLLM, citations } : t
      )
    }))
  },

  clearChat() {
    // Dismiss: cancel the in-flight ask run server-side (stop wasting tokens) before clearing.
    const runId = get().askRunId
    if (runId) void invoke('ai:cancel', { runId }).catch(() => {})
    set({ chat: [], askRunId: null, chatAsking: false })
  },

  // ---- Companion agent (agentic run) ----
  async runAgent(goal, threadId) {
    const g = goal.trim()
    const cur = get().agentRun
    if (!g) return
    if (cur && (cur.status === 'running' || cur.status === 'awaiting' || cur.status === 'awaiting_input'))
      return
    // Supersede any prior run server-side so it stops consuming tokens.
    const prevId = get().agentRunId
    if (prevId) void invoke('agent:cancel', { runId: prevId }).catch(() => {})
    const localId = crypto.randomUUID()
    // Follow-up turn: a finished run in an open session continues in the SAME timeline/session (the
    // backend replays prior history + emits a 'user' event for this turn). A first turn (no run, or no
    // active session) starts a fresh blank run and lazily creates its session below.
    const continuing =
      !!cur && (cur.status === 'done' || cur.status === 'error') && !!get().activeSessionId
    const seed: AgentRun = continuing
      ? { ...(cur as AgentRun), id: localId, status: 'running', summary: null }
      : {
          id: localId,
          goal: g,
          status: 'running',
          narration: '',
          steps: [],
          drafts: [],
          summary: null,
          citations: []
        }
    set({ agentRun: seed, agentRunId: null })
    // Ensure a persisted session backs this run so main can append the transcript. A continuation keeps
    // its existing session; a blank workspace (activeSessionId === null) creates one lazily here.
    let sessionId = get().activeSessionId
    if (!continuing && !sessionId) {
      try {
        const session = await invoke('sessions:create', { title: deriveTitle(g), goal: g })
        sessionId = session.id
        set({ activeSessionId: sessionId })
        void get().loadSessions()
      } catch {
        // Best-effort: a failed session create must not block the live run (it just won't persist).
        sessionId = null
      }
    }
    try {
      const { runId } = await invoke('agent:run', {
        goal: g,
        ...(sessionId ? { sessionId } : {}),
        ...(threadId ? { threadId } : {}),
        ...acctScope(get().selectedAccountId)
      })
      // Stamp the run with its server id; events keyed on runId now match (stale guard).
      set((s) =>
        s.agentRun && s.agentRun.id === localId
          ? { agentRunId: runId, agentRun: { ...s.agentRun, id: runId } }
          : { agentRunId: runId }
      )
      // Replay any events that arrived before the id was stamped (matching this runId only).
      const buffered = pendingAgentEvents.filter((b) => b.runId === runId)
      pendingAgentEvents = []
      for (const b of buffered) get().onAgentEvent(b)
    } catch (e) {
      pendingAgentEvents = []
      const msg = errMsg(e)
      set((s) =>
        s.agentRun
          ? { agentRun: { ...s.agentRun, status: 'error', summary: msg }, agentRunId: null }
          : {}
      )
    }
  },

  onAgentEvent({ runId, event }) {
    // Stale guard: only the live run mutates the workspace.
    if (runId !== get().agentRunId) {
      // A run is seeded locally but its server runId isn't stamped yet → buffer (flushed in runAgent
      // once the id is known, filtered to that runId). Otherwise it's a genuinely stale run → drop.
      if (get().agentRunId === null && get().agentRun?.status === 'running') {
        pendingAgentEvents.push({ runId, event })
      }
      return
    }
    const run = get().agentRun
    if (!run) return
    // Single source of truth for the per-event reduction (shared with history replay). Side effects
    // that aren't part of the AgentRun shape are applied here on top of the folded run.
    const next = foldAgentEvent(run, event, () => crypto.randomUUID())
    // An observation may surface cited threads into the inbox highlight set.
    if (event.type === 'observation' && event.citations.length) {
      const surfaced = [...new Set([...event.citations.map((c) => c.threadId), ...get().surfaced])]
      set({ agentRun: next, surfaced })
      return
    }
    // Terminal events end the live run: clear the live runId so further (stale) events are ignored.
    if (event.type === 'final' || event.type === 'error' || event.type === 'unavailable') {
      set({ agentRun: next, agentRunId: null })
      return
    }
    set({ agentRun: next })
  },

  dispatchUiAction(action) {
    const threadId = action.threadId
    switch (action.kind) {
      case 'open':
        if (threadId) {
          // Mirror EmailCard: exit Focus and collapse a full-screen companion so the opened thread
          // is actually visible (an expanded companion floats over the detail pane).
          get().setBriefMode(false)
          get().setCompanionFull(false)
          void get().openThreadAndSurface(threadId)
        }
        return
      case 'archive':
        if (threadId) void get().archiveThread(threadId)
        return
      case 'snooze':
        if (threadId) void get().snoozeThread(threadId, action.untilMs ?? Date.now() + 3 * 3600_000)
        return
      case 'reply':
        if (threadId) {
          get().setBriefMode(false)
          get().setCompanionFull(false)
          get().openCompose('reply', { threadId, bodyText: action.body })
        }
        return
      case 'unsubscribe':
        // Single-item unsubscribe (a checklist bulk action batches via unsubscribeMessages instead).
        if (action.messageId) void get().unsubscribeMessages([action.messageId])
        return
      case 'tool':
        // No client-side tool dispatch yet; reserved for a future sub-agent.
        return
      case 'link':
        // Grounded CTA: open the real url from the message body in the system browser.
        if (action.url) void invoke('ui:openExternal', { url: action.url }).catch(() => {})
        return
      case 'calendar':
        // Open the .ics attachment as a calendar invite.
        if (action.messageId && action.args && action.args.attachmentId)
          void invoke('ui:addToCalendar', {
            messageId: action.messageId,
            attachmentId: String(action.args.attachmentId)
          }).catch(() => {})
        return
    }
  },

  async unsubscribeMessages(messageIds) {
    if (!messageIds.length) return
    try {
      const { results } = await invoke('unsubscribe:execute', { messageIds })
      const done = results.filter((r) => r.ok)
      const manual = results.filter((r) => !r.ok && r.url)
      const none = results.filter((r) => !r.ok && !r.url)
      // Auto-open the link/mailto opt-outs so the user can finish them (capped to avoid a tab storm).
      for (const r of manual.slice(0, 5)) {
        if (r.url) void invoke('ui:openExternal', { url: r.url }).catch(() => {})
      }
      const parts: string[] = []
      if (done.length) parts.push(`Unsubscribed from ${done.length}`)
      if (manual.length) parts.push(`opened ${manual.length} to finish`)
      if (none.length) parts.push(`${none.length} had no opt-out link`)
      get().pushToast({
        level: done.length ? 'success' : 'info',
        message: parts.length ? parts.join(' · ') : 'Nothing to unsubscribe.'
      })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  answerAgentAsk(askId, text) {
    const run = get().agentRun
    const runId = get().agentRunId
    const trimmed = text.trim()
    if (!run || !runId || !trimmed) return
    // Flip the matching ask step to answered and resume locally; main resumes the suspended run with
    // the reply as the ask_user tool_result (so the agent keeps the whole conversation in context).
    const steps = mapSteps(run.steps, (st) =>
      st.kind === 'ask' && st.askId === askId && st.status === 'awaiting'
        ? { ...st, status: 'answered' as const, answer: trimmed }
        : st
    )
    set({ agentRun: { ...run, steps, status: 'running' } })
    void invoke('agent:answer', { runId, askId, text: trimmed }).catch(() => {})
  },

  async approveAction(actionId, approved) {
    const run = get().agentRun
    if (!run) return
    // The proposal may live at the top level or inside a nested delegation step.
    const found = findStep(
      run.steps,
      (st) => st.kind === 'proposal' && st.actionId === actionId && st.status === 'awaiting'
    )
    if (!found || found.kind !== 'proposal') return
    const step = found
    const runId = get().agentRunId

    if (!approved) {
      // Mark skipped locally (action_result will also confirm) and tell the agent to move on.
      set((s) =>
        s.agentRun
          ? {
              agentRun: {
                ...s.agentRun,
                status: s.agentRun.status === 'awaiting' ? 'running' : s.agentRun.status,
                steps: mapSteps(s.agentRun.steps, (st) =>
                  st.kind === 'proposal' && st.actionId === actionId
                    ? { ...st, status: 'skipped' as const }
                    : st
                )
              }
            }
          : {}
      )
      if (runId) await invoke('agent:approve', { runId, actionId, approved: false }).catch(() => {})
      return
    }

    // Execute the approved action renderer-side via the existing store actions.
    const input = step.input
    const threadId = input.threadId as ThreadId | undefined
    let resultSummary = 'Done.'
    try {
      switch (step.tool) {
        case 'archive_thread':
          if (threadId) await get().archiveThread(threadId)
          resultSummary = 'Archived.'
          break
        case 'trash_thread':
          if (threadId) await get().trashThread(threadId)
          resultSummary = 'Moved to Trash.'
          break
        case 'snooze_thread':
          if (threadId && typeof input.untilMs === 'number')
            await get().snoozeThread(threadId, input.untilMs)
          resultSummary = 'Snoozed.'
          break
        case 'move_thread':
          if (threadId && typeof input.folder === 'string')
            await get().moveThread(threadId, input.folder as WellKnownFolder)
          resultSummary = 'Moved.'
          break
        case 'label_thread':
          // No thread-level label primitive in the store; surface the intent for the user.
          get().pushToast({
            level: 'info',
            message: `Apply label “${String(input.label ?? '')}” from the thread.`
          })
          resultSummary = 'Flagged a label for you to apply.'
          break
        case 'send_reply':
          // NEVER auto-send: open a reply draft for the user to review and send.
          get().openCompose('reply', {
            threadId: threadId ?? null,
            bodyText: typeof input.body === 'string' ? input.body : ''
          })
          resultSummary = 'Opened a reply draft for you to review and send.'
          break
        default:
          resultSummary = 'Done.'
      }
    } catch (e) {
      resultSummary = `Couldn't complete: ${errMsg(e)}`
    }

    set((s) =>
      s.agentRun
        ? {
            agentRun: {
              ...s.agentRun,
              status: s.agentRun.status === 'awaiting' ? 'running' : s.agentRun.status,
              steps: mapSteps(s.agentRun.steps, (st) =>
                st.kind === 'proposal' && st.actionId === actionId
                  ? { ...st, status: 'approved' as const, resultSummary }
                  : st
              )
            }
          }
        : {}
    )
    if (runId)
      await invoke('agent:approve', {
        runId,
        actionId,
        approved: true,
        resultSummary
      }).catch(() => {})
  },

  cancelAgent() {
    const runId = get().agentRunId
    if (runId) void invoke('agent:cancel', { runId }).catch(() => {})
    set((s) =>
      s.agentRun
        ? {
            agentRunId: null,
            agentRun: {
              ...s.agentRun,
              status:
                s.agentRun.status === 'running' || s.agentRun.status === 'awaiting'
                  ? 'done'
                  : s.agentRun.status
            }
          }
        : { agentRunId: null }
    )
  },

  resetAgent() {
    const runId = get().agentRunId
    if (runId) void invoke('agent:cancel', { runId }).catch(() => {})
    pendingAgentEvents = []
    set({ agentRun: null, agentRunId: null })
  },

  // ---- Companion sessions ----
  async loadSessions() {
    const { sessions, groups } = await invoke('sessions:list', {})
    set({ sessions, sessionGroups: groups })
  },

  async selectSession(id) {
    // Cancel any live run before swapping the workspace to historical content.
    const live = get().agentRunId
    if (live) void invoke('agent:cancel', { runId: live }).catch(() => {})
    pendingAgentEvents = []
    set({ activeSessionId: id, agentRunId: null })
    const session = await invoke('sessions:get', { id })
    // Guard against a race where the user opened a different session before this resolved.
    if (get().activeSessionId !== id) return
    if (!session) {
      // The row vanished (e.g. deleted elsewhere) — fall back to a blank workspace.
      set({ agentRun: null })
      return
    }
    // Rebuild the persisted transcript into a complete AgentRun so its history renders.
    set({ agentRun: reduceAgentEvents(session.goal, session.transcript) })
  },

  newSession() {
    // Blank workspace; the persisted row is created lazily on the first run (runAgent).
    set({ activeSessionId: null })
    get().resetAgent()
  },

  async renameSession(id, title) {
    await invoke('sessions:rename', { id, title })
    await get().loadSessions()
  },

  async deleteSession(id) {
    await invoke('sessions:delete', { id })
    // If the deleted session was open, drop back to a blank workspace.
    if (get().activeSessionId === id) get().newSession()
    await get().loadSessions()
  },

  async moveSession(id, groupId) {
    await invoke('sessions:move', { id, groupId })
    await get().loadSessions()
  },

  async createGroup(name) {
    await invoke('sessionGroups:create', { name })
    await get().loadSessions()
  },

  async renameGroup(id, name) {
    await invoke('sessionGroups:rename', { id, name })
    await get().loadSessions()
  },

  async deleteGroup(id) {
    await invoke('sessionGroups:delete', { id })
    await get().loadSessions()
  },

  onSessionsUpdated({ id }) {
    // Re-read the list (metadata/order may have changed). The event also fires on every transcript
    // append during a live run; while a run is live (agentRunId !== null) onAgentEvent already keeps
    // agentRun fresh, so don't clobber it by re-reducing the transcript. Only re-read the open session
    // when idle (a background edit, or the run that just finished — idempotent there).
    void get().loadSessions()
    if (id === get().activeSessionId && get().agentRunId === null) {
      void get().selectSession(id)
    }
  },

  async decomposeEmail(threadId) {
    // Cached: once we have a breakdown for this thread, don't re-run.
    if (get().decompositions[threadId]?.breakdown) return
    set((s) => ({ decompositions: { ...s.decompositions, [threadId]: { loading: true } } }))
    try {
      const res = await invoke('email:decompose', { threadId })
      set((s) => ({
        decompositions: {
          ...s.decompositions,
          [threadId]: res.aiAvailable
            ? { loading: false, breakdown: res.breakdown }
            : { loading: false, error: 'Connect a cloud model in Settings to decompose.' }
        }
      }))
    } catch (e) {
      set((s) => ({
        decompositions: { ...s.decompositions, [threadId]: { loading: false, error: errMsg(e) } }
      }))
    }
  },

  setTab(t) {
    // `briefMode` remains a compatibility shim for existing reveal-the-mail actions.
    set({ tab: t, briefMode: t === 'companion' })
    if (t === 'companion' && !get().brief) void get().loadBrief({ localOnly: true })
  },

  setBriefMode(on) {
    // Brief now means the Companion home; turning it off reveals regular Mail.
    get().setTab(on ? 'companion' : 'list')
  },

  async loadBrief(opts) {
    set({ briefLoading: true })
    try {
      const res = await invoke('brief:get', {
        ...acctScope(get().selectedAccountId),
        ...(opts?.localOnly ? { localOnly: true } : {})
      })
      if (res.aiAvailable) set({ brief: res.brief, briefAiAvailable: true })
      else set({ brief: null, briefAiAvailable: false })
    } finally {
      set({ briefLoading: false })
    }
  },

  async dismissBriefItem(item) {
    // Optimistically rebuild the brief in state without the item so the UI updates instantly,
    // then persist. The dismissal is anchored to messageId (the thread's last message) so the
    // thread resurfaces once a newer message arrives and the anchor goes stale.
    const b = get().brief
    if (b) {
      const drop = (arr: BriefItem[]): BriefItem[] => arr.filter((x) => x.threadId !== item.threadId)
      const hero = b.hero && b.hero.threadId === item.threadId ? null : b.hero
      const pending = drop(b.pending)
      const awaiting = drop(b.awaiting)
      const fyi = drop(b.fyi)
      set({
        brief: {
          ...b,
          hero,
          pending,
          awaiting,
          fyi,
          counts: {
            total: (hero ? 1 : 0) + pending.length + awaiting.length + fyi.length,
            pending: pending.length,
            awaiting: awaiting.length,
            fyi: fyi.length
          }
        }
      })
    }
    try {
      await invoke('brief:dismiss', { threadId: item.threadId, messageId: item.messageId })
      // Soft delete: offer an Undo that resurfaces the thread (deletes the dismissal + reloads).
      get().pushToast({ level: 'success', message: 'Dismissed from your brief', onUndo: () => get().undismissBriefItem(item) })
    } catch (e) {
      // On failure, surface the error and reload to undo the optimistic removal.
      get().pushToast({ level: 'error', message: errMsg(e) })
      void get().loadBrief()
    }
  },

  async undismissBriefItem(item) {
    try {
      await invoke('brief:undismiss', { threadId: item.threadId })
      await get().loadBrief()
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  async loadNudges() {
    const nudges = await invoke('nudges:list', {})
    set({ nudges })
  },

  async refreshNudges() {
    // Re-run the detectors in main, then adopt the recomputed set (vs loadNudges which only re-reads).
    const nudges = await invoke('nudges:refresh', {})
    set({ nudges })
  },

  async dismissNudge(id) {
    await invoke('nudges:dismiss', { id })
    await get().loadNudges()
  },

  async loadReminders() {
    const reminders = await invoke('reminders:list', {})
    set({ reminders })
  },

  async createReminder(title, dueAt) {
    await invoke('reminders:create', { title, dueAt, kind: 'at' })
    await get().loadReminders()
  },

  async completeReminder(id) {
    // Optimistically flip status so the overlay reflects it before the round-trip resolves.
    set((s) => ({
      reminders: s.reminders.map((r) => (r.id === id ? { ...r, status: 'done' } : r))
    }))
    try {
      await invoke('reminders:complete', { id })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
    await get().loadReminders()
  },

  async snoozeReminder(id, untilMs) {
    // Reschedule: clear any fired state and push the due time out so it can fire again.
    set((s) => ({
      reminders: s.reminders.map((r) =>
        r.id === id ? { ...r, dueAt: untilMs, status: 'pending', firedAt: null } : r
      )
    }))
    try {
      await invoke('reminders:snooze', { id, untilMs })
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
    await get().loadReminders()
  },

  async refreshAiStatus() {
    const aiStatus = await invoke('ai:status', {})
    set({ aiStatus })
  },

  async loadSettings() {
    const settings = await invoke('settings:get', {})
    set({ settings })
    applyTheme(settings.theme)
  },

  async saveSettings(patch) {
    const prev = get().settings
    // Optimistic local merge so the panel reflects the change immediately; theme applies right away.
    if (prev) {
      // aiRouting is a per-role partial — deep-merge it onto the full record (a shallow spread would
      // drop the unrouted roles and yield an incomplete map).
      const optimistic: SettingsView = {
        ...prev,
        ...patch,
        aiRouting: patch.aiRouting ? { ...prev.aiRouting, ...patch.aiRouting } : prev.aiRouting
      }
      set({ settings: optimistic })
      if (patch.theme !== undefined) applyTheme(optimistic.theme)
    }
    set({ settingsBusy: true })
    try {
      const settings = await invoke('settings:set', { patch })
      set({ settings })
      applyTheme(settings.theme)
      // AI-affecting fields rebuild the chat backend on the main side; pull the refreshed status.
      if (patch.ollamaBaseUrl !== undefined || patch.aiRouting !== undefined) {
        await get().refreshAiStatus()
      }
    } catch (e) {
      // Revert to the last-known-good view (and theme) on failure.
      if (prev) {
        set({ settings: prev })
        applyTheme(prev.theme)
      }
      get().pushToast({ level: 'error', message: errMsg(e) })
    } finally {
      set({ settingsBusy: false })
    }
  },

  async setSignature(accountId, signature) {
    try {
      await invoke('settings:setSignature', { accountId, signature })
      // Mirror onto the in-memory accounts so a freshly-built compose picks it up without a refetch.
      set((s) => ({
        accounts: s.accounts.map((a) => (a.id === accountId ? { ...a, signature } : a))
      }))
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  async setAiKey(provider, key) {
    // Write-only: the main side stores the key in SecretStore and returns refreshed capabilities
    // (incl. hasKey booleans). The key value is never round-tripped back.
    const aiStatus = await invoke('ai:setKey', { provider, key })
    set({ aiStatus })
  },

  async fetchOllamaModels() {
    try {
      const { models } = await invoke('ai:listOllamaModels', {})
      set({ ollamaModels: models })
    } catch {
      // Ollama unreachable / IPC error — surface as an empty list; the picker shows no on-device
      // options and the user gets a "no models installed" hint from the UI.
      set({ ollamaModels: [] })
    }
  },

  async draftReply(threadId, instruction) {
    if (get().draftingReply) return
    // Supersede any prior (settling) draft run server-side so it stops consuming tokens.
    const prevDraft = get().draftRunId
    if (prevDraft) void invoke('ai:cancel', { runId: prevDraft }).catch(() => {})
    // Ensure a reply composer is open for this thread; if none (or a different thread) is open,
    // build a reply prefill from the thread's latest message so the streamed body lands somewhere.
    let compose = get().compose
    if (!compose || compose.threadId !== threadId) {
      const open = get().detail
      const detail =
        open && open.thread.id === threadId
          ? open
          : await invoke('mail:getThread', { threadId })
      const last = detail.messages[detail.messages.length - 1]
      if (!last) return
      const subject = detail.thread.subject || last.subject || ''
      const reSubject = subject.trim().toLowerCase().startsWith('re:')
        ? subject.trim()
        : `Re: ${subject.trim()}`
      // Minimal reply prefill (To = sender, threading carried). The AI body streams in fresh, so we
      // don't seed a quoted original here. Inlined rather than importing replyPrefill to avoid a
      // store<->components/util circular import.
      get().openCompose('reply', {
        accountId: last.accountId,
        threadId: last.threadId,
        inReplyToMessageId: last.id,
        to: [last.from],
        subject: reSubject
      })
      compose = get().compose
    }
    if (!compose) return
    // Clear the body so the streamed suggestion writes into a clean slate (the user can still edit).
    // We accumulate the streamed plain text in bodyText and mirror it into bodyHtml (the editor reads
    // HTML); onAiChunk re-derives bodyHtml from the running bodyText each delta.
    get().updateCompose({ bodyText: '', bodyHtml: '' })
    set({ draftingReply: true })
    try {
      const { runId } = await invoke('ai:draftReply', {
        threadId,
        ...(instruction && instruction.trim() ? { instruction: instruction.trim() } : {})
      })
      set({ draftRunId: runId })
    } catch (e) {
      set({ draftingReply: false, draftRunId: null })
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  async searchContacts(query, accountIds) {
    if (!query.trim()) return []
    try {
      return await invoke('contacts:search', {
        query,
        ...(accountIds && accountIds.length ? { accountIds } : {}),
        limit: 8
      })
    } catch {
      return []
    }
  },

  async composeAssist(kind, instruction) {
    const compose = get().compose
    if (!compose) return
    // One assist run at a time; supersede any prior (settling) run server-side.
    if (get().composeAssisting) return
    const prev = get().composeAssistRunId
    if (prev) void invoke('ai:cancel', { runId: prev }).catch(() => {})
    // Derive the plain-text source body from the editor HTML BEFORE we clear it — rewrite kinds need
    // the current body as input; 'generate' ignores it but we capture it the same way.
    const bodyText = compose.bodyHtml ? htmlToPlainText(compose.bodyHtml) : compose.bodyText
    // Clear the body so the streamed result writes into a clean slate (the user can still edit).
    // onAiChunk re-derives bodyHtml from the running bodyText each delta, mirroring the draftReply path.
    get().updateCompose({ bodyText: '', bodyHtml: '' })
    set({ composeAssisting: true, composeAssistKind: kind })
    try {
      const { runId } = await invoke('ai:composeAssist', {
        kind,
        ...(instruction && instruction.trim() ? { instruction: instruction.trim() } : {}),
        subject: compose.subject,
        bodyText,
        to: compose.to,
        threadId: compose.threadId
      })
      set({ composeAssistRunId: runId })
    } catch (e) {
      set({ composeAssisting: false, composeAssistRunId: null, composeAssistKind: null })
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  onAiChunk({ runId, delta }) {
    // Route the delta to whichever streaming run owns it (draft reply or compose assist). Both append
    // plain text into the compose body and mirror it into bodyHtml; stale runIds are dropped.
    if (runId !== get().draftRunId && runId !== get().composeAssistRunId) return
    set((s) => {
      if (!s.compose) return {}
      const bodyText = s.compose.bodyText + delta
      // The composer renders HTML; mirror the running plain-text draft into bodyHtml.
      return { compose: { ...s.compose, bodyText, bodyHtml: plainTextToHtml(bodyText) } }
    })
  },

  onAiDone({ runId }) {
    if (runId === get().draftRunId) {
      set({ draftingReply: false, draftRunId: null })
    } else if (runId === get().composeAssistRunId) {
      set({ composeAssisting: false, composeAssistRunId: null, composeAssistKind: null })
    }
  },

  async maybeAutoReply(threadId) {
    // Supersede any auto-draft left over from a previously-open thread BEFORE evaluating this one —
    // even if this thread ends up gated out below. Without this, navigating away mid-draft orphans
    // the in-flight run: the writer-role backend keeps streaming (burning tokens) and a stale card
    // for the wrong thread could linger. Mirrors the prevDraft/prevAsk supersede pattern.
    const prev = get().autoReply
    if (prev && prev.threadId !== threadId) {
      if (prev.runId) void invoke('ai:cancel', { runId: prev.runId }).catch(() => {})
      set({ autoReply: null })
    }
    // Gate: feature on (default true), inbox folder (not the snoozed view), not already handled.
    if (get().settings?.autoSuggestReplies === false) return
    if (get().activeFolder !== 'inbox' || get().snoozedView) return
    if (get().handledAutoReply.has(threadId)) return
    const detail = get().detail
    if (!detail || detail.thread.id !== threadId) return
    const last = detail.messages[detail.messages.length - 1]
    if (!last) return
    // Inbound = the latest message's sender is NOT one of the account's own addresses (email/aliases).
    const account = get().accounts.find((a) => a.id === last.accountId)
    const mine = new Set(
      [account?.email, ...(account?.aliases ?? [])]
        .filter((e): e is string => !!e)
        .map((e) => e.toLowerCase())
    )
    const fromEmail = (last.from.email ?? '').toLowerCase()
    if (!fromEmail || mine.has(fromEmail)) return
    // Mark handled up-front (new Set for immutability) so a reopen mid-flight won't re-enter.
    set((s) => ({ handledAutoReply: new Set(s.handledAutoReply).add(threadId) }))
    set({ autoReply: { threadId, status: 'classifying', text: '', runId: null, reason: '' } })
    try {
      const r = await invoke('ai:replyNeeded', { threadId })
      // Bail if the user moved to another thread while we classified.
      if (get().autoReply?.threadId !== threadId) return
      if (!r.needsReply) {
        set({ autoReply: null })
        return
      }
      set((s) =>
        s.autoReply?.threadId === threadId
          ? { autoReply: { ...s.autoReply, status: 'drafting', reason: r.reason } }
          : {}
      )
      const { runId } = await invoke('ai:autoDraftReply', { threadId })
      // Attach the runId only if this card is still the live one for this thread; otherwise the user
      // navigated away while the start was in flight — cancel the just-started backend run so the
      // frontier-cloud stream doesn't keep producing tokens we'd only drop.
      if (get().autoReply?.threadId === threadId) {
        set((s) => (s.autoReply ? { autoReply: { ...s.autoReply, runId } } : {}))
      } else {
        void invoke('ai:cancel', { runId }).catch(() => {})
      }
    } catch (e) {
      // Transient error (backend momentarily unavailable, or the main process was mid-reload): drop the
      // card AND un-mark the thread as handled so simply reopening it retries, instead of permanently
      // suppressing the auto-draft for the rest of the session.
      console.warn('maybeAutoReply failed; will retry on reopen', e)
      set((s) => {
        const handled = new Set(s.handledAutoReply)
        handled.delete(threadId)
        return s.autoReply?.threadId === threadId
          ? { handledAutoReply: handled, autoReply: null }
          : { handledAutoReply: handled }
      })
    }
  },

  onAutoReplyChunk({ runId, delta }) {
    if (runId !== get().autoReply?.runId) return
    set((s) => (s.autoReply ? { autoReply: { ...s.autoReply, text: s.autoReply.text + delta } } : {}))
  },

  onAutoReplyDone({ runId, text }) {
    if (runId !== get().autoReply?.runId) return
    // A failed/aborted draft resolves with empty text and nothing streamed — drop the card instead of
    // flipping to a 'ready' state that shows an empty editor with a live Send (which would send blank).
    const final = text || get().autoReply?.text || ''
    if (!final.trim()) {
      set({ autoReply: null })
      return
    }
    set((s) =>
      s.autoReply ? { autoReply: { ...s.autoReply, status: 'ready', text: final } } : {}
    )
  },

  setAutoReplyText(text) {
    set((s) => (s.autoReply ? { autoReply: { ...s.autoReply, text } } : {}))
  },

  async sendAutoReply() {
    const ar = get().autoReply
    const d = get().detail
    if (!ar || !d || ar.status === 'sending' || !ar.text.trim()) return
    const last = d.messages[d.messages.length - 1]
    if (!last) return
    set((s) => (s.autoReply ? { autoReply: { ...s.autoReply, status: 'sending' } } : {}))
    const subject = d.thread.subject || last.subject || ''
    const reSubject = subject.trim().toLowerCase().startsWith('re:')
      ? subject.trim()
      : `Re: ${subject.trim()}`
    try {
      await invoke('mail:send', {
        accountId: last.accountId,
        to: [last.from],
        cc: [],
        bcc: [],
        subject: reSubject,
        bodyText: ar.text,
        bodyHtml: plainTextToHtml(ar.text),
        inReplyToMessageId: last.id,
        attachments: []
      })
      set({ autoReply: null })
      await get().refreshThreads()
    } catch (e) {
      // Revert to an editable card so the user can retry/edit.
      set((s) => (s.autoReply ? { autoReply: { ...s.autoReply, status: 'ready' } } : {}))
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  },

  openAutoReplyInComposer() {
    const ar = get().autoReply
    const d = get().detail
    if (!ar || !d) return
    const last = d.messages[d.messages.length - 1]
    if (!last) return
    const subject = d.thread.subject || last.subject || ''
    const reSubject = subject.trim().toLowerCase().startsWith('re:')
      ? subject.trim()
      : `Re: ${subject.trim()}`
    // Skip the composer's signature insertion only when the draft actually integrated one (i.e. the
    // account has a signature, which is what gets passed to the drafting LLM). On the templated
    // fallback (no signature configured / model unavailable) let openCompose append it as usual.
    const account = get().accounts.find((a) => a.id === last.accountId)
    get().openCompose('reply', {
      accountId: last.accountId,
      threadId: last.threadId,
      inReplyToMessageId: last.id,
      to: [last.from],
      subject: reSubject,
      bodyText: ar.text,
      skipSignature: !!account?.signature
    })
    set({ autoReply: null })
  },

  dismissAutoReply() {
    const ar = get().autoReply
    if (ar?.runId) void invoke('ai:cancel', { runId: ar.runId }).catch(() => {})
    // threadId stays in handledAutoReply so reopening the thread will not redraft.
    set({ autoReply: null })
  },

  openCompose(mode, prefill) {
    // When the user prefers a detached composer, a brand-new compose opens in a SEPARATE window via
    // the main process (compose:openWindow) instead of the in-app overlay. Guard against recursion:
    // a window already AT the #compose route renders inline (it IS the detached composer).
    if (
      mode === 'new' &&
      get().settings?.composeInNewWindow &&
      !(window as unknown as { __composeWindow?: boolean }).__composeWindow
    ) {
      void invoke('compose:openWindow', {
        ...(prefill?.to ? { to: prefill.to } : {}),
        ...(prefill?.cc ? { cc: prefill.cc } : {}),
        ...(prefill?.bcc ? { bcc: prefill.bcc } : {}),
        ...(prefill?.subject ? { subject: prefill.subject } : {}),
        ...(prefill?.bodyText ? { bodyText: prefill.bodyText } : {})
      }).catch((e) => get().pushToast({ level: 'error', message: errMsg(e) }))
      return
    }
    const accounts = get().accounts
    const accountId =
      prefill?.accountId ?? get().compose?.accountId ?? accounts[0]?.id
    if (!accountId) return
    const signature = accounts.find((a) => a.id === accountId)?.signature ?? null
    // The composer edits HTML. Seed bodyHtml from the prefill's HTML quote when present, else from
    // its plain-text quote. For a brand-new compose this is empty. The account signature is inserted
    // above the (quoted) body so reply/forward keep the original below the signature.
    const quoteHtml = prefill?.bodyHtml ?? plainTextToHtml(prefill?.bodyText ?? '')
    let bodyHtml = quoteHtml
    if (signature && !prefill?.skipSignature) {
      const sigHtml = plainTextToHtml(signature)
      bodyHtml = bodyHtml ? `${sigHtml}<br><br>${bodyHtml}` : `<br><br>${sigHtml}`
    }
    bodyHtml = bodyHtml ? sanitizeComposeHtml(bodyHtml) : ''
    const cc = fmtAddrList(prefill?.cc)
    const bcc = fmtAddrList(prefill?.bcc)
    set({
      compose: {
        draftId: prefill?.draftId ?? null,
        accountId,
        mode,
        threadId: prefill?.threadId ?? null,
        inReplyToMessageId: prefill?.inReplyToMessageId ?? null,
        to: fmtAddrList(prefill?.to),
        cc,
        bcc,
        showCcBcc: cc.length > 0 || bcc.length > 0,
        subject: prefill?.subject ?? '',
        bodyText: htmlToPlainText(bodyHtml),
        bodyHtml,
        attachments: prefill?.attachments ?? []
      },
      composeBusy: false,
      composeError: null
    })
  },

  async openDraft(id) {
    const draft = await invoke('mail:getDraft', { id })
    const cc = fmtAddrList(draft.cc)
    const bcc = fmtAddrList(draft.bcc)
    // Prefer the persisted rich body; fall back to HTML-ifying the plain text for older drafts.
    const bodyHtml = sanitizeComposeHtml(draft.bodyHtml ?? plainTextToHtml(draft.bodyText))
    set({
      compose: {
        draftId: draft.id,
        accountId: draft.accountId,
        mode: draft.mode,
        threadId: draft.threadId,
        inReplyToMessageId: draft.inReplyToMessageId,
        to: fmtAddrList(draft.to),
        cc,
        bcc,
        showCcBcc: cc.length > 0 || bcc.length > 0,
        subject: draft.subject,
        bodyText: draft.bodyText,
        bodyHtml,
        // Attachment bytes are NOT round-tripped through a saved draft (metadata only); start empty.
        attachments: []
      },
      composeBusy: false,
      composeError: null
    })
  },

  updateCompose(patch) {
    set((s) => (s.compose ? { compose: { ...s.compose, ...patch } } : {}))
  },

  closeCompose() {
    // If an AI draft or compose-assist run is streaming into this composer, cancel it server-side.
    const runId = get().draftRunId
    if (runId) void invoke('ai:cancel', { runId }).catch(() => {})
    const assistRunId = get().composeAssistRunId
    if (assistRunId) void invoke('ai:cancel', { runId: assistRunId }).catch(() => {})
    set({
      compose: null,
      composeBusy: false,
      composeError: null,
      draftingReply: false,
      draftRunId: null,
      composeAssisting: false,
      composeAssistRunId: null,
      composeAssistKind: null
    })
    // A detached compose window has nothing left to show — close it.
    closeComposeWindowIfDetached()
  },

  hydrateCompose(state) {
    // Restore the full compose snapshot verbatim (ComposeHandoff is structurally identical to
    // ComposeState). This BYPASSES openCompose's new-window routing so a handed-off draft always
    // renders inline in whichever window received the 'compose:hydrate' event.
    set({
      compose: state as unknown as ComposeState,
      composeBusy: false,
      composeError: null,
      ready: true
    })
  },

  async popOutCompose() {
    const c = get().compose
    if (!c) return
    // The autosaved draft persists; draftId travels in the state so the new window keeps editing it.
    await invoke('compose:popOut', { state: c })
    // Clear this (inline, main) composer now that the detached window owns the draft.
    get().closeCompose()
  },

  async popInCompose() {
    const c = get().compose
    if (!c) return
    await invoke('compose:popIn', { state: c })
    // We're the detached window; close after handing the draft back to the main window.
    window.close()
  },

  async saveDraft() {
    const c = get().compose
    if (!c) return null
    // The editor holds HTML; sanitize it and derive the plain-text fallback for the text/plain part.
    const bodyHtml = c.bodyHtml ? sanitizeComposeHtml(c.bodyHtml) : ''
    const bodyText = bodyHtml ? htmlToPlainText(bodyHtml) : c.bodyText
    const saved = await invoke('mail:saveDraft', {
      ...(c.draftId ? { draftId: c.draftId } : {}),
      accountId: c.accountId,
      to: parseAddrList(c.to),
      cc: parseAddrList(c.cc),
      bcc: parseAddrList(c.bcc),
      subject: c.subject,
      bodyText,
      ...(bodyHtml ? { bodyHtml } : {}),
      attachments: c.attachments,
      mode: c.mode,
      threadId: c.threadId,
      inReplyToMessageId: c.inReplyToMessageId
    })
    // Persist the returned id so subsequent (debounced) saves update the same draft.
    set((s) => (s.compose ? { compose: { ...s.compose, draftId: saved.id } } : {}))
    return saved.id
  },

  async send() {
    const c = get().compose
    if (!c || get().composeBusy) return
    const to = parseAddrList(c.to)
    if (to.length === 0) {
      set({ composeError: 'Add at least one recipient.' })
      return
    }
    set({ composeBusy: true, composeError: null })
    // Sanitize the editor HTML and derive the plain-text alternative for the text/plain MIME part.
    const bodyHtml = c.bodyHtml ? sanitizeComposeHtml(c.bodyHtml) : ''
    const bodyText = bodyHtml ? htmlToPlainText(bodyHtml) : c.bodyText
    try {
      await invoke('mail:send', {
        accountId: c.accountId,
        to,
        cc: parseAddrList(c.cc),
        bcc: parseAddrList(c.bcc),
        subject: c.subject,
        bodyText,
        ...(bodyHtml ? { bodyHtml } : {}),
        attachments: c.attachments,
        ...(c.draftId ? { draftId: c.draftId } : {}),
        ...(c.inReplyToMessageId ? { inReplyToMessageId: c.inReplyToMessageId } : {})
      })
      set({ compose: null, composeBusy: false, composeError: null })
      // A detached compose window has done its job — close it (the main window stays put).
      closeComposeWindowIfDetached()
      await get().refreshThreads()
      if (get().activeFolder === 'drafts') await get().loadDrafts()
    } catch (e) {
      set({
        composeBusy: false,
        composeError: e instanceof Error ? e.message : String(e)
      })
    }
  },

  async discardDraft(id) {
    const targetId = id ?? get().compose?.draftId ?? null
    const composeOpen = get().compose !== null
    // Optimistically drop it from the in-memory list so any surfacing UI (reading-pane draft card,
    // Drafts list) updates immediately — don't wait on the IPC + draftsChanged round-trip.
    if (targetId) set({ drafts: get().drafts.filter((d) => d.id !== targetId) })
    if (targetId) await invoke('mail:deleteDraft', { id: targetId })
    if (composeOpen && (!id || id === get().compose?.draftId)) {
      set({ compose: null, composeBusy: false, composeError: null })
      // A detached compose window has discarded its draft — close it.
      closeComposeWindowIfDetached()
    }
    if (get().activeFolder === 'drafts') await get().loadDrafts()
  },

  async loadDrafts() {
    const drafts = await invoke('mail:listDrafts', {})
    set({ drafts })
  },

  onChangeset(cs) {
    // Idempotent reconciliation against the authoritative store. The thread list is an indexed,
    // folder-scoped query (cheap) and is the source of truth for row membership/counts — refetch it
    // (this is NOT the old per-mutation refetch; it only fires on a real sync changeset). The open
    // thread is re-fetched ONLY when the changeset actually touched one of its messages, so an open
    // reading pane never flickers/re-marks on unrelated deltas.
    scheduleBackgroundReconcile(get)
    const sel = get().selectedThreadId
    const open = get().detail
    if (sel && open && cs) {
      const ids = new Set(open.messages.map((m) => m.id))
      const touched = cs.items.some((i) => i.threadId === sel || ids.has(i.messageId))
      if (touched) {
        void invoke('mail:getThread', { threadId: sel })
          .then((detail) => {
            // Guard against a race where the user moved on before this resolved.
            if (get().selectedThreadId === sel) set({ detail })
          })
          .catch(() => {})
      }
    }
    // Focus regeneration is coalesced with the list refresh above. A long backfill emits many sync
    // pages and label-batch events; starting one model-backed Brief per event would swamp the app.
  },

  onNudge(n) {
    set((s) => ({ nudges: [n, ...s.nudges.filter((x) => x.id !== n.id)] }))
  },

  onSyncStatus(s) {
    set((state) => ({
      syncStatuses: [...state.syncStatuses.filter((x) => x.accountId !== s.accountId), s]
    }))
  },

  onModelProgress(p) {
    const cur = get().modelDownload
    // Once dismissed by the user, stay hidden for the session (still no-op on terminal phases).
    if (p.phase === 'ready' || p.phase === 'fallback') {
      set({ modelDownload: { ...cur, visible: false } })
      return
    }
    if (cur.dismissed) return
    set({
      modelDownload: {
        ...cur,
        visible: true,
        pct: p.pct ?? cur.pct,
        loaded: p.loaded ?? cur.loaded,
        total: p.total ?? cur.total
      }
    })
  },

  dismissModelDownload() {
    set((s) => ({ modelDownload: { ...s.modelDownload, visible: false, dismissed: true } }))
  },

  onDevStatus(s) {
    set({ devStatus: s })
  },

  onLlmCalls(s) {
    // The telemetry service already caps + orders newest-first; adopt the snapshot as-is.
    set({ llmCalls: s.calls })
  },

  setDevPanel(open) {
    set({ devPanelOpen: open })
  },

  async checkForUpdates() {
    try {
      const res = await invoke('app:checkForUpdates', {})
      if (!res.ok && res.reason === 'unsupported') {
        get().pushToast({ level: 'info', message: 'Updates are only available in the installed app.' })
      }
      // Real outcomes (available/none/error) arrive asynchronously via 'ui:toast' from the updater.
    } catch (e) {
      get().pushToast({ level: 'error', message: errMsg(e) })
    }
  }
}))
