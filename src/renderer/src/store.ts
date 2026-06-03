import { create } from 'zustand'
import { invoke } from './ipc/client'
import { fmtWhen } from './components/snooze'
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
} from '@shared/domain/model'
import type { ComposeAttachment } from '@shared/ipc/contract'
import type { ThreadId, MessageId, LabelId, AccountId } from '@shared/domain/ids'
import type { SyncStatus, ChangeSet } from '@shared/domain/events'
import type { AICapabilities, ChatProvider } from '@shared/domain/ai'
import type { SearchResultItem, SearchFilters } from '@shared/domain/search'
import type { AskResult, Citation } from '@shared/domain/ask'
import type { Digest } from '@shared/domain/digest'
import type { Nudge, Reminder } from '@shared/domain/reminders'
import type { SettingsView, SettingsPatch } from '@shared/domain/settings'
import { applyTheme } from './theme'
import {
  htmlToPlainText,
  plainTextToHtml,
  sanitizeComposeHtml
} from './components/richText'

export type View = 'mail' | 'ask' | 'catchup' | 'nudges' | 'settings'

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

/** A transient toast in the on-screen stack. `undoToken` (when set) wires an Undo affordance. */
export interface Toast {
  id: string
  level: 'info' | 'success' | 'error'
  message: string
  undoToken?: string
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
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * The threads actually rendered in the inbox list: the folder-scoped `threads` narrowed by the
 * active AI/user label tab. Single source of truth so InboxPane render order and keyboard `j/k`
 * navigation stay aligned.
 */
export function visibleThreads(s: Pick<AppState, 'threads' | 'activeLabel'>): Thread[] {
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
  view: View
  accounts: Account[]
  labels: Label[]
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
  /** First-run on-device AI model-download banner state (see ModelDownloadState). */
  modelDownload: ModelDownloadState
  /** Renderer-safe settings view (settings:get), or null until first load. */
  settings: SettingsView | null
  /** True while a settings:get/set round-trip is in flight (drives the panel's busy state). */
  settingsBusy: boolean
  nudges: Nudge[]
  reminders: Reminder[]
  catchup: Digest | null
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
  catchupLoading: boolean
  chat: ChatTurn[]
  chatAsking: boolean
  /** runId of the most-recently-started ask:queryStream run; deltas for any other runId are ignored. */
  askRunId: string | null
  /** runId of the in-flight ai:draftReply stream, else null. Deltas for stale runIds are dropped. */
  draftRunId: string | null
  /** true while an ai:draftReply suggestion is streaming into the composer. */
  draftingReply: boolean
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
  /** thread ids currently highlighted ("surfaced") in the inbox by a companion answer */
  surfaced: ThreadId[]
  /** width of the inbox list column in px (resizable + persisted) */
  inboxWidth: number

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
  removeAccount: (accountId: AccountId) => Promise<void>
  closeDetail: () => void
  setSurfaced: (ids: ThreadId[]) => void
  openThreadAndSurface: (id: ThreadId) => Promise<void>
  setInboxWidth: (w: number) => void
  setView: (v: View) => void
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
  loadCatchup: () => Promise<void>
  loadNudges: () => Promise<void>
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
  /** BYOK: switch the active chat provider (+ model for cloud). Refreshes aiStatus. */
  setAiProvider: (provider: ChatProvider, model?: string) => Promise<void>
  // ---- AI draft reply (streaming) ----
  /**
   * Open the composer as a reply to the given thread (if not already) and stream an AI-suggested
   * body into it via ai:draftReply. Editable before send. `instruction` is an optional one-liner.
   */
  draftReply: (threadId: ThreadId, instruction?: string) => Promise<void>
  /** ai:draftReply delta for `runId`; appended to the open compose body iff it's the live draft run. */
  onAiChunk: (p: { runId: string; delta: string }) => void
  /** ai:draftReply terminal event; clears the drafting flag for the live run. */
  onAiDone: (p: { runId: string; text: string }) => void
  // ---- compose ----
  /** Open the composer for a new message (mode='new') or with a reply/forward/draft prefill. */
  openCompose: (mode: DraftMode, prefill?: ComposePrefill) => void
  /** Open an existing draft by id (loads via mail:getDraft) into the composer. */
  openDraft: (id: string) => Promise<void>
  /** Patch the active compose form (no-op when the composer is closed). */
  updateCompose: (patch: Partial<ComposeState>) => void
  /** Close the composer without saving/deleting. */
  closeCompose: () => void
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
  /** Manually trigger an update check (Settings button); results surface via toast. */
  checkForUpdates: () => Promise<void>
}

export const INBOX_MIN_WIDTH = 320
export const INBOX_MAX_WIDTH = 720
const INBOX_WIDTH_KEY = 'ui.inboxWidth'

function loadInboxWidth(): number {
  try {
    const v = Number(localStorage.getItem(INBOX_WIDTH_KEY))
    if (Number.isFinite(v) && v >= INBOX_MIN_WIDTH && v <= INBOX_MAX_WIDTH) return v
  } catch {
    /* ignore */
  }
  return 420
}

export const useStore = create<AppState>((set, get) => ({
  ready: false,
  view: 'mail',
  accounts: [],
  labels: [],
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
  modelDownload: EMPTY_MODEL_DOWNLOAD,
  settings: null,
  settingsBusy: false,
  nudges: [],
  reminders: [],
  catchup: null,
  search: EMPTY_SEARCH,
  threadsLoadingMore: false,
  threadsHasMore: true,
  ask: null,
  asking: false,
  catchupLoading: false,
  chat: [],
  chatAsking: false,
  askRunId: null,
  draftRunId: null,
  draftingReply: false,
  companionOpen: true,
  companionFull: false,
  sidebarOpen: false,
  cmdkOpen: false,
  settingsOpen: false,
  nudgesOpen: false,
  addingAccount: null,
  accountError: null,
  surfaced: [],
  inboxWidth: loadInboxWidth(),
  compose: null,
  composeBusy: false,
  composeError: null,
  drafts: [],

  async init() {
    const [accounts, labels] = await Promise.all([
      invoke('mail:listAccounts', {}),
      invoke('mail:listLabels', {})
    ])
    set({ accounts, labels, ready: true })
    await get().refreshThreads()
    await Promise.all([
      get().loadNudges(),
      get().refreshAiStatus(),
      get().loadReminders(),
      get().loadCatchup(),
      get().loadSettings()
    ])
    // Details is open by default: preview the most recent thread (without marking it read).
    const first = get().threads[0]
    if (first) await get().selectThread(first.id, false)
  },

  setCompanion(on) {
    set((s) => ({ companionOpen: on, companionFull: on ? s.companionFull : false }))
  },
  setCompanionFull(on) {
    set((s) => ({ companionFull: on, companionOpen: on ? true : s.companionOpen }))
  },
  setSidebar(on) {
    set({ sidebarOpen: on })
  },
  setCmdk(on) {
    set({ cmdkOpen: on })
  },
  setSettings(on) {
    if (on) void get().loadSettings()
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

  closeDetail() {
    set({ detail: null, selectedThreadId: null })
  },
  setSurfaced(ids) {
    set({ surfaced: ids })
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

  setView(view) {
    set({ view })
    if (view === 'catchup' && !get().catchup) void get().loadCatchup()
    if (view === 'nudges') void get().loadNudges()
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

  async refreshThreads() {
    // First page; pagination resets. `threadsHasMore` is true iff the page came back full.
    if (get().snoozedView) {
      const threads = await invoke('mail:listThreads', { limit: PAGE_SIZE, offset: 0, snoozed: true })
      set({ threads, threadsHasMore: threads.length >= PAGE_SIZE, threadsLoadingMore: false })
      return
    }
    const folder = get().activeFolder
    const threads = await invoke('mail:listThreads', {
      limit: PAGE_SIZE,
      offset: 0,
      ...(folder ? { folder } : {})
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
        ? await invoke('mail:listThreads', { limit: PAGE_SIZE, offset, snoozed: true })
        : await invoke('mail:listThreads', {
            limit: PAGE_SIZE,
            offset,
            ...(s.activeFolder ? { folder: s.activeFolder } : {})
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
    set({ detail })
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
    const toast: Toast = { id: t.id ?? crypto.randomUUID(), level: t.level, message: t.message, ...(t.undoToken ? { undoToken: t.undoToken } : {}) }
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

  async applyLabel(messageId, labelId) {
    await invoke('mail:assignLabel', { messageId, labelId })
    const sel = get().selectedThreadId
    if (sel) {
      const detail = await invoke('mail:getThread', { threadId: sel })
      set({ detail })
    }
    void get().refreshThreads()
  },

  async removeLabel(messageId, labelId) {
    await invoke('mail:removeLabel', { messageId, labelId })
    const sel = get().selectedThreadId
    if (sel) {
      const detail = await invoke('mail:getThread', { threadId: sel })
      set({ detail })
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
      const { runId } = await invoke('ask:queryStream', { question: q })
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

  async loadCatchup() {
    set({ catchupLoading: true })
    try {
      const catchup = await invoke('catchup:get', { sinceHours: 24 * 14 })
      set({ catchup })
    } finally {
      set({ catchupLoading: false })
    }
  },

  async loadNudges() {
    const nudges = await invoke('nudges:list', {})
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
      const optimistic: SettingsView = { ...prev, ...patch }
      set({ settings: optimistic })
      if (patch.theme !== undefined) applyTheme(optimistic.theme)
    }
    set({ settingsBusy: true })
    try {
      const settings = await invoke('settings:set', { patch })
      set({ settings })
      applyTheme(settings.theme)
      // AI-affecting fields rebuild the chat backend on the main side; pull the refreshed status.
      if (
        patch.chatProvider !== undefined ||
        patch.chatModel !== undefined ||
        patch.ollamaBaseUrl !== undefined ||
        patch.ollamaModel !== undefined ||
        patch.providerMode !== undefined
      ) {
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

  async setAiProvider(provider, model) {
    const aiStatus = await invoke('ai:setProvider', {
      provider,
      ...(model !== undefined ? { model } : {})
    })
    set({ aiStatus })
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

  onAiChunk({ runId, delta }) {
    if (runId !== get().draftRunId) return
    set((s) => {
      if (!s.compose) return {}
      const bodyText = s.compose.bodyText + delta
      // The composer renders HTML; mirror the running plain-text draft into bodyHtml.
      return { compose: { ...s.compose, bodyText, bodyHtml: plainTextToHtml(bodyText) } }
    })
  },

  onAiDone({ runId }) {
    if (runId !== get().draftRunId) return
    set({ draftingReply: false, draftRunId: null })
  },

  openCompose(mode, prefill) {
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
    if (signature) {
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
    // If an AI draft is streaming into this composer, cancel it server-side (stop wasting tokens).
    const runId = get().draftRunId
    if (runId) void invoke('ai:cancel', { runId }).catch(() => {})
    set({ compose: null, composeBusy: false, composeError: null, draftingReply: false, draftRunId: null })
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
    if (targetId) await invoke('mail:deleteDraft', { id: targetId })
    if (composeOpen && (!id || id === get().compose?.draftId)) {
      set({ compose: null, composeBusy: false, composeError: null })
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
    void get().refreshThreads()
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
