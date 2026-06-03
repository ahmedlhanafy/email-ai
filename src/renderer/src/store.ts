import { create } from 'zustand'
import { invoke } from './ipc/client'
import type {
  Account,
  Thread,
  Message,
  Label,
  ProviderFamily,
  WellKnownFolder
} from '@shared/domain/model'
import type { ThreadId, MessageId, LabelId, AccountId } from '@shared/domain/ids'
import type { SyncStatus } from '@shared/domain/events'
import type { AICapabilities } from '@shared/domain/ai'
import type { SearchResultItem } from '@shared/domain/search'
import type { AskResult, Citation } from '@shared/domain/ask'
import type { Digest } from '@shared/domain/digest'
import type { Nudge, Reminder } from '@shared/domain/reminders'

export type View = 'mail' | 'ask' | 'catchup' | 'nudges' | 'settings'

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[]
  usedLLM?: boolean
  pending?: boolean
}

interface ThreadDetail {
  thread: Thread
  messages: Message[]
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
  /** Active AI/user label filter applied on top of the folder scope (display-name match). */
  activeLabel: string | null
  selectedThreadId: ThreadId | null
  detail: ThreadDetail | null
  syncStatuses: SyncStatus[]
  aiStatus: AICapabilities | null
  nudges: Nudge[]
  reminders: Reminder[]
  catchup: Digest | null
  search: SearchResultItem[] | null
  ask: AskResult | null
  asking: boolean
  catchupLoading: boolean
  chat: ChatTurn[]
  chatAsking: boolean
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
  refreshThreads: () => Promise<void>
  selectThread: (id: ThreadId, markRead?: boolean) => Promise<void>
  setFlags: (messageId: MessageId, flags: { isRead?: boolean; isStarred?: boolean }) => Promise<void>
  downloadAttachment: (messageId: MessageId, attachmentId: string) => Promise<void>
  createFilter: (name: string) => Promise<void>
  applyLabel: (messageId: MessageId, labelId: LabelId) => Promise<void>
  removeLabel: (messageId: MessageId, labelId: LabelId) => Promise<void>
  runSearch: (q: string) => Promise<void>
  clearQuery: () => void
  sendChat: (question: string) => Promise<void>
  clearChat: () => void
  loadCatchup: () => Promise<void>
  loadNudges: () => Promise<void>
  dismissNudge: (id: string) => Promise<void>
  loadReminders: () => Promise<void>
  createReminder: (title: string, dueAt: number) => Promise<void>
  refreshAiStatus: () => Promise<void>
  onChangeset: () => void
  onNudge: (n: Nudge) => void
  onSyncStatus: (s: SyncStatus) => void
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
  activeLabel: null,
  selectedThreadId: null,
  detail: null,
  syncStatuses: [],
  aiStatus: null,
  nudges: [],
  reminders: [],
  catchup: null,
  search: null,
  ask: null,
  asking: false,
  catchupLoading: false,
  chat: [],
  chatAsking: false,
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
      get().loadCatchup()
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
    set({ activeFolder: folder, activeLabel: null })
    await get().refreshThreads()
    // Preview the first thread of the newly-selected folder without marking it read.
    const first = get().threads[0]
    if (first) await get().selectThread(first.id, false)
    else set({ detail: null, selectedThreadId: null })
  },

  async refreshThreads() {
    const folder = get().activeFolder
    const threads = await invoke('mail:listThreads', {
      limit: 200,
      ...(folder ? { folder } : {})
    })
    set({ threads })
  },

  async selectThread(id, markRead = true) {
    set({ selectedThreadId: id })
    const detail = await invoke('mail:getThread', { threadId: id })
    set({ detail })
    if (markRead) {
      // mark unread messages read
      for (const m of detail.messages) {
        if (!m.isRead) void get().setFlags(m.id, { isRead: true })
      }
    }
  },

  async setFlags(messageId, flags) {
    await invoke('mail:setFlags', { messageId, ...flags })
    const sel = get().selectedThreadId
    if (sel) {
      const detail = await invoke('mail:getThread', { threadId: sel })
      set({ detail })
    }
    void get().refreshThreads()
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
    if (!q.trim()) return set({ search: null })
    const results = await invoke('search:query', { query: q, limit: 25 })
    set({ search: results, ask: null })
  },

  clearQuery() {
    set({ search: null })
  },

  async sendChat(question) {
    const q = question.trim()
    if (!q || get().chatAsking) return
    const userTurn: ChatTurn = { id: crypto.randomUUID(), role: 'user', content: q }
    const pendingId = crypto.randomUUID()
    const pendingTurn: ChatTurn = { id: pendingId, role: 'assistant', content: '', pending: true }
    set((s) => ({ chat: [...s.chat, userTurn, pendingTurn], chatAsking: true }))
    try {
      const res = await invoke('ask:query', { question: q })
      set((s) => ({
        chat: s.chat.map((t) =>
          t.id === pendingId
            ? { ...t, content: res.answer, citations: res.citations, usedLLM: res.usedLLM, pending: false }
            : t
        ),
        surfaced: [...new Set(res.citations.map((c) => c.threadId))]
      }))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      set((s) => ({
        chat: s.chat.map((t) =>
          t.id === pendingId ? { ...t, content: `Error: ${msg}`, pending: false } : t
        )
      }))
    } finally {
      set({ chatAsking: false })
    }
  },

  clearChat() {
    set({ chat: [] })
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

  async refreshAiStatus() {
    const aiStatus = await invoke('ai:status', {})
    set({ aiStatus })
  },

  onChangeset() {
    void get().refreshThreads()
    const sel = get().selectedThreadId
    if (sel) void get().selectThread(sel)
  },

  onNudge(n) {
    set((s) => ({ nudges: [n, ...s.nudges.filter((x) => x.id !== n.id)] }))
  },

  onSyncStatus(s) {
    set((state) => ({
      syncStatuses: [...state.syncStatuses.filter((x) => x.accountId !== s.accountId), s]
    }))
  }
}))
