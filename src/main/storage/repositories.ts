import { ulid } from 'ulid'
import type { DB } from './db'
import type {
  Reminder,
  ReminderKind,
  ReminderStatus,
  Nudge,
  NudgeKind
} from '@shared/domain/reminders'
import {
  newThreadId,
  newMessageId,
  newLabelId,
  asAccountId,
  asMessageId,
  asThreadId,
  asLabelId,
  asProviderMessageId,
  type AccountId,
  type MessageId,
  type ThreadId,
  type LabelId,
  type ProviderMessageId,
  type ProviderThreadId
} from '@shared/domain/ids'
import {
  DEFAULT_AI_LABELS,
  OTHER_AI_LABEL_NAME,
  familyOf,
  type Account,
  type AiLabelDef,
  type Attachment,
  type Draft,
  type DraftMode,
  type EmailAddress,
  type Label,
  type LabelKind,
  type LabelSource,
  type Message,
  type MessageLabel,
  type ProviderKind,
  type Thread,
  type WellKnown,
  type WellKnownFolder
} from '@shared/domain/model'
import type { SendInput } from '../providers/types'
import type { EmbedBackend } from '@shared/domain/ai'
import type { ContactSuggestion } from '@shared/ipc/contract'
import type { AgentEvent } from '@shared/domain/agent'
import type { AgentSession, SessionGroup, SessionSummary } from '@shared/domain/sessions'

export interface SyncStateDTO {
  accountId: AccountId
  cursor: string | null
  phase: string
  pageToken: string | null
  lastSyncedAt: number | null
  mailboxVersion: number
}

/**
 * One affected message produced by a thread-granular mutator: its canonical id plus the owning
 * account and provider-native id the handler needs to drive provider write-back + echo suppression.
 */
export interface AffectedMessage {
  messageId: MessageId
  accountId: AccountId
  providerId: ProviderMessageId
}

export type ThreadWriteResult = AffectedMessage[]

export interface UpsertMessageInput {
  accountId: AccountId
  providerId: ProviderMessageId
  providerThreadId: ProviderThreadId
  internetMessageId: string | null
  from: EmailAddress
  to: EmailAddress[]
  cc: EmailAddress[]
  subject: string
  snippet: string
  bodyText: string
  bodyHtml: string | null
  date: number
  isRead: boolean
  isStarred: boolean
  folder: string
  /**
   * Additional well-known folder placements beyond the primary `folder`. Providers whose model lets
   * one message live in several folders at once (e.g. Gmail mail-to-self carries both SENT and INBOX)
   * surface the secondary placements here so the message shows up in each. Each entry becomes a second
   * well-known folder label. Default [].
   */
  extraFolders?: string[]
  attachments: Attachment[]
  /** provider-native label/category names (default []) */
  providerLabels?: string[]
}

/** Title-case a provider folder name for display, e.g. 'inbox' -> 'Inbox', 'sent items' -> 'Sent Items'. */
function titleCase(s: string): string {
  return s
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

/** Map a provider folder name to a canonical well-known bucket, else null. */
function wellKnownOf(folder: string): WellKnown | null {
  const map: Record<string, WellKnown> = {
    inbox: 'inbox',
    sent: 'sent',
    drafts: 'drafts',
    archive: 'archive',
    trash: 'trash',
    spam: 'spam'
  }
  return map[folder.trim().toLowerCase()] ?? null
}

const j = (v: unknown): string => JSON.stringify(v)
const p = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

export class Repositories {
  readonly accounts: AccountsRepo
  readonly threads: ThreadsRepo
  readonly messages: MessagesRepo
  readonly labels: LabelsRepo
  readonly syncState: SyncStateRepo
  readonly search: SearchRepo
  readonly reminders: RemindersRepo
  readonly nudges: NudgesRepo
  readonly sessions: SessionsRepo
  readonly drafts: DraftsRepo
  readonly outbox: OutboxRepo
  readonly pendingWrites: PendingWritesRepo

  constructor(readonly db: DB) {
    this.accounts = new AccountsRepo(db)
    this.labels = new LabelsRepo(db)
    this.threads = new ThreadsRepo(db, this.labels)
    this.search = new SearchRepo(db)
    this.messages = new MessagesRepo(db, this.threads, this.labels, this.search)
    this.syncState = new SyncStateRepo(db)
    this.reminders = new RemindersRepo(db)
    this.nudges = new NudgesRepo(db)
    this.sessions = new SessionsRepo(db)
    this.drafts = new DraftsRepo(db)
    this.outbox = new OutboxRepo(db)
    this.pendingWrites = new PendingWritesRepo(db)
  }

  /** Run a function inside a single write transaction (enforces single-writer atomicity). */
  tx<T>(fn: () => T): T {
    return this.db.transaction(fn)()
  }
}

class AccountsRepo {
  constructor(private db: DB) {}

  upsert(a: Account): void {
    this.db
      .prepare(
        `INSERT INTO accounts (id, kind, family, email, display_name, aliases, signature, created_at)
         VALUES (@id, @kind, @family, @email, @displayName, @aliases, @signature, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           kind=excluded.kind, family=excluded.family, email=excluded.email,
           display_name=excluded.display_name, aliases=excluded.aliases, signature=excluded.signature`
      )
      .run({
        id: a.id,
        kind: a.kind,
        family: a.family,
        email: a.email,
        displayName: a.displayName,
        aliases: j(a.aliases),
        signature: a.signature,
        createdAt: a.createdAt
      })
  }

  /** Update just the per-account signature (null clears it). */
  setSignature(id: AccountId, signature: string | null): void {
    this.db.prepare(`UPDATE accounts SET signature = ? WHERE id = ?`).run(signature, id)
  }

  list(): Account[] {
    return this.db
      .prepare(`SELECT * FROM accounts ORDER BY created_at`)
      .all()
      .map((r) => this.map(r as AccountRow))
  }

  get(id: AccountId): Account | null {
    const r = this.db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as AccountRow | undefined
    return r ? this.map(r) : null
  }

  private map(r: AccountRow): Account {
    return {
      id: asAccountId(r.id),
      kind: r.kind as ProviderKind,
      family: familyOf(r.kind as ProviderKind),
      email: r.email,
      displayName: r.display_name,
      aliases: p<string[]>(r.aliases, []),
      signature: r.signature,
      createdAt: r.created_at
    }
  }
}

class ThreadsRepo {
  constructor(
    private db: DB,
    private labels: LabelsRepo
  ) {}

  ensureThread(
    accountId: AccountId,
    providerThreadId: ProviderThreadId,
    seed: { subject: string; date: number; snippet: string }
  ): ThreadId {
    const existing = this.db
      .prepare(`SELECT id FROM threads WHERE account_id = ? AND provider_thread_id = ?`)
      .get(accountId, providerThreadId) as { id: string } | undefined
    if (existing) return asThreadId(existing.id)

    const id = newThreadId()
    this.db
      .prepare(
        `INSERT INTO threads (id, account_id, provider_thread_id, subject, participants, last_date, message_count, unread_count, snippet)
         VALUES (?, ?, ?, ?, '[]', ?, 0, 0, ?)`
      )
      .run(id, accountId, providerThreadId, seed.subject, seed.date, seed.snippet)
    return id
  }

  recompute(threadId: ThreadId): void {
    const msgs = this.db
      .prepare(
        `SELECT from_json, to_json, subject, snippet, date, is_read FROM messages WHERE thread_id = ? ORDER BY date`
      )
      .all(threadId) as Array<Pick<MessageRow, 'from_json' | 'to_json' | 'subject' | 'snippet' | 'date' | 'is_read'>>
    if (msgs.length === 0) return

    const last = msgs[msgs.length - 1]
    const participants = new Map<string, EmailAddress>()
    let unread = 0
    for (const m of msgs) {
      const from = p<EmailAddress>(m.from_json, { email: '' })
      if (from.email) participants.set(from.email.toLowerCase(), from)
      for (const t of p<EmailAddress[]>(m.to_json, [])) {
        if (t.email) participants.set(t.email.toLowerCase(), t)
      }
      if (!m.is_read) unread++
    }
    this.db
      .prepare(
        `UPDATE threads SET subject=?, participants=?, last_date=?, message_count=?, unread_count=?, snippet=? WHERE id=?`
      )
      .run(last.subject, j([...participants.values()]), last.date, msgs.length, unread, last.snippet, threadId)
  }

  /**
   * Resolve every canonical message in a thread together with its owning account and provider-native
   * id. Triage handlers need these to fan a single thread-level intent out to per-message provider
   * write-backs + echo fingerprints.
   */
  private affectedMessages(threadId: ThreadId): ThreadWriteResult {
    const rows = this.db
      .prepare(`SELECT id, account_id, provider_id FROM messages WHERE thread_id = ?`)
      .all(threadId) as Array<{ id: string; account_id: string; provider_id: string }>
    return rows.map((r) => ({
      messageId: asMessageId(r.id),
      accountId: asAccountId(r.account_id),
      providerId: asProviderMessageId(r.provider_id)
    }))
  }

  /**
   * Move every message in the thread into a well-known folder: rewrite messages.folder and reconcile
   * the provider-sourced folder labels (drop any existing well-known folder label, attach the new
   * one) so listThreads' folder scoping stays correct. Returns the affected canonical messageIds +
   * their providerIds so the handler can issue the matching provider write-back + echo fingerprint.
   */
  setThreadFolder(threadId: ThreadId, folder: WellKnownFolder): ThreadWriteResult {
    const affected = this.affectedMessages(threadId)
    if (affected.length === 0) return affected
    const targetLabelId = this.labels.ensureLabel({
      accountId: affected[0].accountId,
      name: titleCase(folder),
      kind: 'folder',
      wellKnown: folder
    })
    for (const m of affected) {
      this.db.prepare(`UPDATE messages SET folder = ? WHERE id = ?`).run(folder, m.messageId)
      // Drop any provider-sourced well-known FOLDER labels currently on the message (cross-cutting
      // markers like starred/important are NOT folders and are left untouched), then attach the target.
      this.db
        .prepare(
          `DELETE FROM message_labels
           WHERE message_id = ? AND source = 'provider' AND label_id IN (
             SELECT id FROM labels WHERE kind = 'folder' AND well_known IS NOT NULL
           )`
        )
        .run(m.messageId)
      this.labels.assign(m.messageId, targetLabelId, 'provider')
    }
    this.recompute(threadId)
    return affected
  }

  /** Mark every message in the thread read/unread. Returns affected ids for provider write-back + echo. */
  markThreadRead(threadId: ThreadId, isRead: boolean): ThreadWriteResult {
    const affected = this.affectedMessages(threadId)
    this.db.prepare(`UPDATE messages SET is_read = ? WHERE thread_id = ?`).run(isRead ? 1 : 0, threadId)
    this.recompute(threadId)
    return affected
  }

  /** Star/unstar every message in the thread. Returns affected ids for provider write-back + echo. */
  starThread(threadId: ThreadId, isStarred: boolean): ThreadWriteResult {
    const affected = this.affectedMessages(threadId)
    this.db
      .prepare(`UPDATE messages SET is_starred = ? WHERE thread_id = ?`)
      .run(isStarred ? 1 : 0, threadId)
    this.recompute(threadId)
    return affected
  }

  get(threadId: ThreadId): Thread | null {
    const r = this.db.prepare(`SELECT * FROM threads WHERE id = ?`).get(threadId) as ThreadRow | undefined
    return r ? this.map(r) : null
  }

  /** Resolve the provider-native thread id for a canonical thread (for reply threading on send). */
  providerThreadId(threadId: ThreadId): ProviderThreadId | null {
    const r = this.db
      .prepare(`SELECT provider_thread_id FROM threads WHERE id = ?`)
      .get(threadId) as { provider_thread_id: string } | undefined
    return r ? (r.provider_thread_id as ProviderThreadId) : null
  }

  list(opts: {
    accountIds?: AccountId[]
    limit?: number
    offset?: number
    folder?: WellKnownFolder
    /** when true, return ONLY currently-snoozed threads (the Snoozed view); folder is ignored. */
    snoozed?: boolean
  }): Thread[] {
    const limit = opts.limit ?? 100
    const offset = opts.offset ?? 0
    const now = Date.now()
    const conds: string[] = []
    const params: unknown[] = []
    if (opts.accountIds && opts.accountIds.length > 0) {
      conds.push(`t.account_id IN (${opts.accountIds.map(() => '?').join(',')})`)
      params.push(...opts.accountIds)
    }
    if (opts.snoozed) {
      // Snoozed view: only threads whose snooze window is still in the future.
      conds.push(`t.snooze_until IS NOT NULL AND t.snooze_until > ?`)
      params.push(now)
    } else {
      // Every non-snoozed listing (inbox included) excludes currently-snoozed threads. A thread
      // is snoozed iff snooze_until > now; expired snoozes fall through and reappear normally.
      conds.push(`(t.snooze_until IS NULL OR t.snooze_until <= ?)`)
      params.push(now)
      if (opts.folder) {
        // A thread is in `folder` iff any of its messages carries the corresponding
        // well-known folder label. Key off labels.well_known (identity), never the display name.
        conds.push(`EXISTS (
          SELECT 1 FROM messages m
          JOIN message_labels ml ON ml.message_id = m.id
          JOIN labels l ON l.id = ml.label_id
          WHERE m.thread_id = t.id AND l.well_known = ?
        )`)
        params.push(opts.folder)
      }
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT t.* FROM threads t ${where} ORDER BY t.last_date DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as ThreadRow[]
    const threads = rows.map((r) => this.map(r))
    for (const t of threads) t.labels = this.labelsForThread(t.id)
    return threads
  }

  /**
   * Total unread message count across all accounts' Inbox folders, excluding currently-snoozed
   * threads (mirrors the inbox listing semantics). Drives the dock/taskbar unread badge. Optionally
   * scope to specific accounts.
   */
  inboxUnreadTotal(accountIds?: AccountId[]): number {
    const now = Date.now()
    const conds: string[] = [`(t.snooze_until IS NULL OR t.snooze_until <= ?)`]
    const params: unknown[] = [now]
    if (accountIds && accountIds.length > 0) {
      conds.push(`t.account_id IN (${accountIds.map(() => '?').join(',')})`)
      params.push(...accountIds)
    }
    // A thread is in the Inbox iff any of its messages carries the inbox well-known folder label.
    conds.push(`EXISTS (
      SELECT 1 FROM messages m
      JOIN message_labels ml ON ml.message_id = m.id
      JOIN labels l ON l.id = ml.label_id
      WHERE m.thread_id = t.id AND l.well_known = 'inbox'
    )`)
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(t.unread_count), 0) AS n FROM threads t WHERE ${conds.join(' AND ')}`)
      .get(...params) as { n: number }
    return row.n
  }

  /** Snooze a thread until `untilMs` (epoch ms). It disappears from non-snoozed listings until then. */
  snooze(threadId: ThreadId, untilMs: number): void {
    this.db.prepare(`UPDATE threads SET snooze_until = ? WHERE id = ?`).run(untilMs, threadId)
  }

  /** Clear a thread's snooze immediately (e.g. user un-snoozes from the Snoozed view). */
  unsnooze(threadId: ThreadId): void {
    this.db.prepare(`UPDATE threads SET snooze_until = NULL WHERE id = ?`).run(threadId)
  }

  /**
   * Thread ids whose snooze window has passed (snooze_until <= now). The heartbeat/scheduler sweep
   * uses this to surface re-emerged threads (e.g. raise a nudge) and may then unsnooze them.
   */
  listDueSnoozed(now: number): ThreadId[] {
    const rows = this.db
      .prepare(`SELECT id FROM threads WHERE snooze_until IS NOT NULL AND snooze_until <= ?`)
      .all(now) as Array<{ id: string }>
    return rows.map((r) => asThreadId(r.id))
  }

  private labelsForThread(threadId: ThreadId): MessageLabel[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT l.id, l.name, l.color, ml.source, ml.confidence
         FROM message_labels ml
         JOIN labels l ON l.id = ml.label_id
         JOIN messages m ON m.id = ml.message_id
         WHERE m.thread_id = ?`
      )
      .all(threadId) as Array<{ id: string; name: string; color: string | null; source: string; confidence: number | null }>
    return rows.map((r) => ({
      labelId: asLabelId(r.id),
      name: r.name,
      color: r.color,
      source: r.source as LabelSource,
      confidence: r.confidence
    }))
  }

  private map(r: ThreadRow): Thread {
    return {
      id: asThreadId(r.id),
      accountId: asAccountId(r.account_id),
      subject: r.subject,
      participants: p<EmailAddress[]>(r.participants, []),
      lastDate: r.last_date,
      messageCount: r.message_count,
      unreadCount: r.unread_count,
      snippet: r.snippet,
      labels: [],
      snoozeUntil: r.snooze_until
    }
  }
}

class MessagesRepo {
  constructor(
    private db: DB,
    private threads: ThreadsRepo,
    private labels: LabelsRepo,
    private search: SearchRepo
  ) {}

  /** Idempotent upsert by (accountId, providerId). Returns the stable canonical id. */
  upsert(input: UpsertMessageInput): { id: MessageId; threadId: ThreadId; isNew: boolean } {
    const threadId = this.threads.ensureThread(input.accountId, input.providerThreadId, {
      subject: input.subject,
      date: input.date,
      snippet: input.snippet
    })

    const existing = this.db
      .prepare(`SELECT id, has_embedding FROM messages WHERE account_id = ? AND provider_id = ?`)
      .get(input.accountId, input.providerId) as { id: string; has_embedding: number } | undefined

    const id = existing ? asMessageId(existing.id) : newMessageId()
    const row = {
      id,
      accountId: input.accountId,
      threadId,
      providerId: input.providerId,
      internetMessageId: input.internetMessageId,
      fromJson: j(input.from),
      toJson: j(input.to),
      ccJson: j(input.cc),
      subject: input.subject,
      snippet: input.snippet,
      bodyText: input.bodyText,
      bodyHtml: input.bodyHtml,
      date: input.date,
      isRead: input.isRead ? 1 : 0,
      isStarred: input.isStarred ? 1 : 0,
      folder: input.folder,
      attachments: j(input.attachments)
    }

    if (existing) {
      this.db
        .prepare(
          `UPDATE messages SET thread_id=@threadId, internet_message_id=@internetMessageId,
             from_json=@fromJson, to_json=@toJson, cc_json=@ccJson, subject=@subject, snippet=@snippet,
             body_text=@bodyText, body_html=@bodyHtml, date=@date, is_read=@isRead, is_starred=@isStarred,
             folder=@folder, attachments_json=@attachments
           WHERE id=@id`
        )
        .run(row)
    } else {
      this.db
        .prepare(
          `INSERT INTO messages (id, account_id, thread_id, provider_id, internet_message_id,
             from_json, to_json, cc_json, subject, snippet, body_text, body_html, date,
             is_read, is_starred, folder, attachments_json, has_embedding)
           VALUES (@id, @accountId, @threadId, @providerId, @internetMessageId,
             @fromJson, @toJson, @ccJson, @subject, @snippet, @bodyText, @bodyHtml, @date,
             @isRead, @isStarred, @folder, @attachments, 0)`
        )
        .run(row)
    }

    // messages_fts is an EXTERNAL-CONTENT FTS5 index over `messages` kept in sync by triggers, so the
    // INSERT/UPDATE above already reindexed this row — no manual FTS write here.

    // Reconcile provider-sourced labels (folder + native categories) for this message.
    this.db.prepare(`DELETE FROM message_labels WHERE message_id=? AND source='provider'`).run(id)
    const folderLabelId = this.labels.ensureLabel({
      accountId: input.accountId,
      name: titleCase(input.folder),
      kind: 'folder',
      wellKnown: wellKnownOf(input.folder)
    })
    this.labels.assign(id, folderLabelId, 'provider')
    // Secondary placements (e.g. a Gmail mail-to-self that is in both Sent and Inbox): attach each as
    // its own well-known folder label so the message surfaces in every folder it belongs to. Skip any
    // that duplicate the primary folder. ensureLabel dedupes by (name, kind, account).
    for (const extra of input.extraFolders ?? []) {
      if (extra.trim().toLowerCase() === input.folder.trim().toLowerCase()) continue
      const extraLabelId = this.labels.ensureLabel({
        accountId: input.accountId,
        name: titleCase(extra),
        kind: 'folder',
        wellKnown: wellKnownOf(extra)
      })
      this.labels.assign(id, extraLabelId, 'provider')
    }
    for (const name of input.providerLabels ?? []) {
      const labelId = this.labels.ensureLabel({ accountId: input.accountId, name, kind: 'category' })
      this.labels.assign(id, labelId, 'provider')
    }

    this.threads.recompute(threadId)
    return { id, threadId, isNew: !existing }
  }

  get(id: MessageId): Message | null {
    const r = this.db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as MessageRow | undefined
    return r ? this.hydrate(r) : null
  }

  listByThread(threadId: ThreadId): Message[] {
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE thread_id = ? ORDER BY date`)
      .all(threadId) as MessageRow[]
    return rows.map((r) => this.hydrate(r))
  }

  setFlags(id: MessageId, flags: { isRead?: boolean; isStarred?: boolean }): void {
    const sets: string[] = []
    const params: Record<string, unknown> = { id }
    if (flags.isRead !== undefined) {
      sets.push('is_read=@isRead')
      params.isRead = flags.isRead ? 1 : 0
    }
    if (flags.isStarred !== undefined) {
      sets.push('is_starred=@isStarred')
      params.isStarred = flags.isStarred ? 1 : 0
    }
    if (sets.length === 0) return
    this.db.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE id=@id`).run(params)
    const tid = this.db.prepare(`SELECT thread_id FROM messages WHERE id = ?`).get(id) as { thread_id: string } | undefined
    if (tid) this.threads.recompute(asThreadId(tid.thread_id))
  }

  markEmbedded(id: MessageId, value: boolean): void {
    this.db.prepare(`UPDATE messages SET has_embedding=? WHERE id=?`).run(value ? 1 : 0, id)
  }

  listUnembedded(limit: number): Array<{ id: MessageId; text: string }> {
    const rows = this.db
      .prepare(
        `SELECT id, subject, body_text FROM messages WHERE has_embedding = 0 ORDER BY date DESC LIMIT ?`
      )
      .all(limit) as Array<{ id: string; subject: string; body_text: string }>
    return rows.map((r) => ({ id: asMessageId(r.id), text: `${r.subject}\n\n${r.body_text}`.slice(0, 4000) }))
  }

  /**
   * Messages with no AI-sourced label yet (for backfill labeling). When `sinceMs` is given, mail
   * older than that epoch-ms cutoff is excluded so the labeler doesn't even consider historical mail
   * outside the configured labeling window.
   */
  listUnlabeled(limit: number, sinceMs: number | null = null): MessageId[] {
    const sinceClause = sinceMs !== null ? `AND m.date >= ?` : ''
    const params: Array<number> = sinceMs !== null ? [sinceMs, limit] : [limit]
    const rows = this.db
      .prepare(
        `SELECT m.id FROM messages m
         WHERE NOT EXISTS (
           SELECT 1 FROM message_labels ml WHERE ml.message_id = m.id AND ml.source = 'ai'
         ) ${sinceClause}
         ORDER BY m.date DESC LIMIT ?`
      )
      .all(...params) as Array<{ id: string }>
    return rows.map((r) => asMessageId(r.id))
  }

  /** Every message id, newest first, up to `limit` — drives a full re-label sweep over existing mail. */
  listAllIds(limit: number): MessageId[] {
    const rows = this.db
      .prepare(`SELECT id FROM messages ORDER BY date DESC LIMIT ?`)
      .all(limit) as Array<{ id: string }>
    return rows.map((r) => asMessageId(r.id))
  }

  count(): number {
    return (this.db.prepare(`SELECT COUNT(*) as c FROM messages`).get() as { c: number }).c
  }

  /**
   * Recipient autocomplete mined from existing mail (there is no contacts table). Unions every address
   * seen in from_json (a single {name?,email} object → json_extract), to_json and cc_json (arrays →
   * json_each), aggregates by lowercased email with a frequency count, the most-recent message date as
   * lastSeen, and a representative display name (the most-recent non-empty name). Matches `query` as a
   * case-insensitive substring of the email or name; scopes by `accountIds` when given; orders by
   * frequency desc then recency. Empty-email rows are dropped.
   */
  searchContacts(
    query: string,
    opts: { accountIds?: AccountId[]; limit?: number } = {}
  ): ContactSuggestion[] {
    const limit = opts.limit ?? 8
    const q = `%${query.trim().toLowerCase()}%`

    const accountFilter =
      opts.accountIds && opts.accountIds.length > 0
        ? ` WHERE account_id IN (${opts.accountIds.map(() => '?').join(',')})`
        : ''
    const accountParams = opts.accountIds && opts.accountIds.length > 0 ? opts.accountIds : []

    // Each leg yields (email, name, date). from_json is a single object; to/cc are arrays.
    const sql = `
      WITH addrs AS (
        SELECT json_extract(from_json, '$.email') AS email,
               json_extract(from_json, '$.name')  AS name,
               date
          FROM messages${accountFilter}
        UNION ALL
        SELECT json_extract(t.value, '$.email') AS email,
               json_extract(t.value, '$.name')  AS name,
               m.date
          FROM messages m, json_each(m.to_json) t${accountFilter ? accountFilter.replace('account_id', 'm.account_id') : ''}
        UNION ALL
        SELECT json_extract(cc.value, '$.email') AS email,
               json_extract(cc.value, '$.name')  AS name,
               m.date
          FROM messages m, json_each(m.cc_json) cc${accountFilter ? accountFilter.replace('account_id', 'm.account_id') : ''}
      )
      SELECT lower(email) AS email,
             (SELECT a2.name FROM addrs a2
               WHERE lower(a2.email) = lower(addrs.email) AND a2.name IS NOT NULL AND a2.name <> ''
               ORDER BY a2.date DESC LIMIT 1) AS name,
             COUNT(*) AS frequency,
             MAX(date) AS lastSeen
        FROM addrs
       WHERE email IS NOT NULL AND email <> ''
         AND (lower(email) LIKE ? OR lower(COALESCE(name, '')) LIKE ?)
       GROUP BY lower(email)
       ORDER BY frequency DESC, lastSeen DESC
       LIMIT ?
    `
    // Params are bound positionally in source order: each `${accountFilter}` leg (×3), then q, q, limit.
    const params: unknown[] = [
      ...accountParams,
      ...accountParams,
      ...accountParams,
      q,
      q,
      limit
    ]
    const rows = this.db.prepare(sql).all(...params) as Array<{
      email: string
      name: string | null
      frequency: number
      lastSeen: number
    }>
    return rows.map((r) => ({
      email: r.email,
      ...(r.name ? { name: r.name } : {}),
      frequency: r.frequency,
      lastSeen: r.lastSeen
    }))
  }

  /**
   * Resolve what the future `mail:getAttachment` handler needs: the owning account, the
   * provider-native message id, and the attachment metadata — all from a canonical messageId.
   * Returns null if the message or attachment is unknown. (Bytes are fetched from the provider
   * by the handler; we only persist attachment metadata, not the blob.)
   */
  resolveAttachment(
    messageId: MessageId,
    attachmentId: string
  ): {
    accountId: AccountId
    providerId: ProviderMessageId
    attachment: Attachment
  } | null {
    const r = this.db
      .prepare(`SELECT account_id, provider_id, attachments_json FROM messages WHERE id = ?`)
      .get(messageId) as
      | { account_id: string; provider_id: string; attachments_json: string }
      | undefined
    if (!r) return null
    const attachment = p<Attachment[]>(r.attachments_json, []).find((a) => a.id === attachmentId)
    if (!attachment) return null
    return {
      accountId: asAccountId(r.account_id),
      providerId: asProviderMessageId(r.provider_id),
      attachment
    }
  }

  findIdByProvider(accountId: AccountId, providerId: ProviderMessageId): MessageId | null {
    const r = this.db
      .prepare(`SELECT id FROM messages WHERE account_id = ? AND provider_id = ?`)
      .get(accountId, providerId) as { id: string } | undefined
    return r ? asMessageId(r.id) : null
  }

  /**
   * Tombstone sweep support for a full resync: list the local messages of `accountId` the caller must
   * test against the resync's `seen` set — any whose provider id was NOT seen were deleted server-side
   * while our cursor was invalid and would otherwise linger as orphans. The caller deletes the missing
   * ids (inside a transaction) and emits a changeset so the UI drops them. Returns {id, threadId,
   * providerId} so the caller can filter and build the changeset without a second lookup.
   *
   * A whole-mailbox resync (`folders` omitted) covers EVERY folder, so the sweep must consider all of
   * the account's messages — scoping to surviving folders would miss a folder the server emptied out.
   * Pass `folders` only for a genuinely folder-scoped resync, to keep the sweep from nuking messages in
   * folders that resync never visited.
   */
  listForTombstoneSweep(
    accountId: AccountId,
    folders?: string[]
  ): Array<{ id: MessageId; threadId: ThreadId; providerId: ProviderMessageId }> {
    let sql = `SELECT id, thread_id, provider_id FROM messages WHERE account_id = ?`
    const params: unknown[] = [accountId]
    if (folders !== undefined) {
      if (folders.length === 0) return []
      sql += ` AND lower(folder) IN (${folders.map(() => '?').join(',')})`
      params.push(...folders.map((f) => f.trim().toLowerCase()))
    }
    const rows = this.db.prepare(sql).all(...params) as Array<{
      id: string
      thread_id: string
      provider_id: string
    }>
    return rows.map((r) => ({
      id: asMessageId(r.id),
      threadId: asThreadId(r.thread_id),
      providerId: asProviderMessageId(r.provider_id)
    }))
  }

  delete(id: MessageId): void {
    const r = this.db.prepare(`SELECT thread_id FROM messages WHERE id = ?`).get(id) as
      | { thread_id: string }
      | undefined
    // The AFTER DELETE trigger on `messages` removes this row from the external-content FTS index, so
    // only the vec index (no triggers) needs an explicit delete here.
    this.db.prepare(`DELETE FROM messages WHERE id = ?`).run(id)
    this.search.deleteVec(id)
    if (r) this.threads.recompute(asThreadId(r.thread_id))
  }

  private hydrate(r: MessageRow): Message {
    return {
      id: asMessageId(r.id),
      accountId: asAccountId(r.account_id),
      threadId: asThreadId(r.thread_id),
      providerId: asProviderMessageId(r.provider_id),
      internetMessageId: r.internet_message_id,
      from: p<EmailAddress>(r.from_json, { email: '' }),
      to: p<EmailAddress[]>(r.to_json, []),
      cc: p<EmailAddress[]>(r.cc_json, []),
      subject: r.subject,
      snippet: r.snippet,
      bodyText: r.body_text,
      bodyHtml: r.body_html,
      date: r.date,
      isRead: !!r.is_read,
      isStarred: !!r.is_starred,
      folder: r.folder,
      labels: this.labels.listForMessage(asMessageId(r.id)),
      attachments: p<Attachment[]>(r.attachments_json, []),
      hasEmbedding: !!r.has_embedding
    }
  }
}

class LabelsRepo {
  constructor(private db: DB) {}

  ensureLabel(input: {
    accountId: AccountId | null
    name: string
    kind: LabelKind
    color?: string | null
    wellKnown?: WellKnown | null
  }): LabelId {
    const existing = this.db
      .prepare(
        `SELECT id FROM labels WHERE name = ? AND kind = ? AND ${input.accountId ? 'account_id = ?' : 'account_id IS NULL'}`
      )
      .get(...(input.accountId ? [input.name, input.kind, input.accountId] : [input.name, input.kind])) as
      | { id: string }
      | undefined
    if (existing) return asLabelId(existing.id)

    const id = newLabelId()
    this.db
      .prepare(
        `INSERT INTO labels (id, account_id, name, kind, color, well_known) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.accountId, input.name, input.kind, input.color ?? null, input.wellKnown ?? null)
    return id
  }

  /**
   * Seed the built-in AI categories from DEFAULT_AI_LABELS as account-global category rows
   * (kind='category', builtin=1) carrying their description, sort_order (seed index) and color.
   * Idempotent on every boot: only inserts a default when a same-named category row is absent, so it
   * never clobbers a user's edits or re-creates a label they deleted within the same session boot.
   */
  ensureAiLabels(): void {
    DEFAULT_AI_LABELS.forEach((d, i) => {
      const existing = this.db
        .prepare(
          `SELECT id FROM labels WHERE kind = 'category' AND account_id IS NULL AND name = ?`
        )
        .get(d.name) as { id: string } | undefined
      if (existing) return
      this.db
        .prepare(
          `INSERT INTO labels (id, account_id, name, kind, color, well_known, description, sort_order, builtin)
           VALUES (?, NULL, ?, 'category', ?, NULL, ?, ?, 1)`
        )
        .run(newLabelId(), d.name, d.color, d.description, i)
    })
  }

  /**
   * One-time cleanup for provider labels that leaked Gmail's INTERNAL ids/flags as their display name
   * before label-name resolution existed: account-scoped category/user rows named like a raw Gmail
   * label id (`Label_8809584915824913902`) or a system star flag (`YELLOW_STAR`, `RED_BANG`, …). Drop
   * their message assignments and the orphaned label rows so the sidebar stops showing gibberish. Real
   * user labels are stored by their human name and never match these patterns. Idempotent on every boot.
   */
  pruneLeakedProviderLabels(): void {
    const match = `account_id IS NOT NULL AND kind IN ('category','user')
        AND (name GLOB 'Label_*' OR name GLOB '*_STAR' OR name GLOB '*_BANG'
             OR name IN ('BLUE_INFO', 'ORANGE_GUILLEMET', 'GREEN_CHECK', 'PURPLE_QUESTION'))`
    this.db
      .prepare(`DELETE FROM message_labels WHERE label_id IN (SELECT id FROM labels WHERE ${match})`)
      .run()
    this.db.prepare(`DELETE FROM labels WHERE ${match}`).run()
  }

  assign(messageId: MessageId, labelId: LabelId, source: LabelSource, confidence?: number): void {
    this.db
      .prepare(
        `INSERT INTO message_labels (message_id, label_id, source, confidence) VALUES (?, ?, ?, ?)
         ON CONFLICT(message_id, label_id, source) DO UPDATE SET confidence=excluded.confidence`
      )
      .run(messageId, labelId, source, confidence ?? null)
  }

  /**
   * The AI category taxonomy is mutually exclusive: a message carries AT MOST ONE ai-sourced
   * category label at a time. Before (re)classifying, drop any existing ai-sourced rows that point
   * at an AI category label. The taxonomy is now DYNAMIC, so we match every account-global
   * kind='category' label via a subquery rather than a hardcoded name list. Manual and provider
   * labels are untouched. Callers assign the new category right after.
   */
  clearAiCategory(messageId: MessageId): void {
    this.db
      .prepare(
        `DELETE FROM message_labels
         WHERE message_id = ? AND source = 'ai' AND label_id IN (
           SELECT id FROM labels WHERE kind = 'category' AND account_id IS NULL
         )`
      )
      .run(messageId)
  }

  /**
   * Atomically swap a message's AI category to exactly `labelId`: clear any prior ai-category then
   * assign the new one. Keeps the taxonomy mutually exclusive at the repo level (single-writer).
   */
  assignAiCategory(messageId: MessageId, labelId: LabelId, confidence?: number): void {
    this.clearAiCategory(messageId)
    this.assign(messageId, labelId, 'ai', confidence)
  }

  remove(messageId: MessageId, labelId: LabelId, source?: LabelSource): void {
    if (source) {
      this.db
        .prepare(`DELETE FROM message_labels WHERE message_id=? AND label_id=? AND source=?`)
        .run(messageId, labelId, source)
    } else {
      this.db.prepare(`DELETE FROM message_labels WHERE message_id=? AND label_id=?`).run(messageId, labelId)
    }
  }

  listForMessage(messageId: MessageId): MessageLabel[] {
    const rows = this.db
      .prepare(
        `SELECT l.id, l.name, l.color, ml.source, ml.confidence
         FROM message_labels ml JOIN labels l ON l.id = ml.label_id
         WHERE ml.message_id = ?`
      )
      .all(messageId) as Array<{ id: string; name: string; color: string | null; source: string; confidence: number | null }>
    return rows.map((r) => ({
      labelId: asLabelId(r.id),
      name: r.name,
      color: r.color,
      source: r.source as LabelSource,
      confidence: r.confidence
    }))
  }

  listAll(): Label[] {
    const rows = this.db.prepare(`SELECT * FROM labels ORDER BY kind, name`).all() as LabelRow[]
    return rows.map((r) => ({
      id: asLabelId(r.id),
      accountId: r.account_id ? asAccountId(r.account_id) : null,
      name: r.name,
      kind: r.kind as LabelKind,
      color: r.color,
      wellKnown: r.well_known as WellKnown | null,
      description: r.description,
      sortOrder: r.sort_order
    }))
  }

  /** Map a labels row into an AiLabelDef (category rows always have a color + description). */
  private mapAiLabel(r: LabelRow): AiLabelDef {
    return {
      id: asLabelId(r.id),
      name: r.name,
      description: r.description ?? '',
      color: r.color ?? '#7d8590',
      sortOrder: r.sort_order,
      builtin: !!r.builtin
    }
  }

  /** The active AI classification taxonomy: account-global category labels, in display order. */
  listAiLabels(): AiLabelDef[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM labels WHERE kind = 'category' AND account_id IS NULL ORDER BY sort_order, name`
      )
      .all() as LabelRow[]
    return rows.map((r) => this.mapAiLabel(r))
  }

  /**
   * Whether an account-global category with this name already exists (case-insensitive). Guards the
   * NULL-account_id hole: SQLite's UNIQUE(account_id, name, kind) treats every NULL account_id as
   * distinct, so it does NOT prevent duplicate AI-category names on its own.
   */
  private aiLabelNameTaken(name: string, excludeId?: LabelId): boolean {
    const row = this.db
      .prepare(
        `SELECT id FROM labels
         WHERE kind = 'category' AND account_id IS NULL AND name = ? COLLATE NOCASE
           AND (? IS NULL OR id <> ?)`
      )
      .get(name, excludeId ?? null, excludeId ?? null) as { id: string } | undefined
    return !!row
  }

  /** Create a user AI category (builtin=0) at the end of the taxonomy (sort_order = max+1). */
  createAiLabel(input: { name: string; description: string; color: string }): AiLabelDef {
    if (this.aiLabelNameTaken(input.name)) {
      throw new Error(`An AI label named "${input.name}" already exists`)
    }
    const max = this.db
      .prepare(
        `SELECT COALESCE(MAX(sort_order), -1) AS m FROM labels WHERE kind = 'category' AND account_id IS NULL`
      )
      .get() as { m: number }
    const id = newLabelId()
    this.db
      .prepare(
        `INSERT INTO labels (id, account_id, name, kind, color, well_known, description, sort_order, builtin)
         VALUES (?, NULL, ?, 'category', ?, NULL, ?, ?, 0)`
      )
      .run(id, input.name, input.color, input.description, max.m + 1)
    const r = this.db.prepare(`SELECT * FROM labels WHERE id = ?`).get(id) as LabelRow
    return this.mapAiLabel(r)
  }

  /** Patch an AI category in place (name/description/color/sortOrder). Returns the updated def. */
  updateAiLabel(
    id: LabelId,
    patch: { name?: string; description?: string; color?: string; sortOrder?: number }
  ): AiLabelDef {
    const sets: string[] = []
    const params: Record<string, unknown> = { id }
    if (patch.name !== undefined) {
      if (this.aiLabelNameTaken(patch.name, id)) {
        throw new Error(`An AI label named "${patch.name}" already exists`)
      }
      sets.push('name = @name')
      params.name = patch.name
    }
    if (patch.description !== undefined) {
      sets.push('description = @description')
      params.description = patch.description
    }
    if (patch.color !== undefined) {
      sets.push('color = @color')
      params.color = patch.color
    }
    if (patch.sortOrder !== undefined) {
      sets.push('sort_order = @sortOrder')
      params.sortOrder = patch.sortOrder
    }
    if (sets.length > 0) {
      this.db
        .prepare(
          `UPDATE labels SET ${sets.join(', ')} WHERE id = @id AND kind = 'category' AND account_id IS NULL`
        )
        .run(params)
    }
    const r = this.db.prepare(`SELECT * FROM labels WHERE id = ?`).get(id) as LabelRow | undefined
    if (!r) throw new Error('ai label not found')
    return this.mapAiLabel(r)
  }

  /**
   * Delete an AI category. message_labels rows referencing it cascade-delete via the FK. The fixed
   * "Other" catch-all is protected: it must always exist as the classifier's fallback target, so a
   * delete attempt on it is rejected.
   */
  deleteAiLabel(id: LabelId): void {
    const r = this.db
      .prepare(`SELECT name FROM labels WHERE id = ? AND kind = 'category' AND account_id IS NULL`)
      .get(id) as { name: string } | undefined
    if (r && r.name.toLowerCase() === OTHER_AI_LABEL_NAME.toLowerCase()) {
      throw new Error(`The "${OTHER_AI_LABEL_NAME}" category is fixed and cannot be deleted`)
    }
    this.db.prepare(`DELETE FROM labels WHERE id = ? AND kind = 'category'`).run(id)
  }
}

class SyncStateRepo {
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

/**
 * Structured search filters consumed by SearchRepo's SQL candidate builder. Mirrors the query
 * parser's SearchFilters; kept as its own interface so the storage layer doesn't import the search
 * module (avoids a cycle) and `folder` is a plain string at the SQL boundary.
 */
export interface SearchFilterCriteria {
  from?: string
  to?: string
  subject?: string
  label?: string
  folder?: string
  isUnread?: boolean
  isStarred?: boolean
  hasAttachment?: boolean
  before?: number
  after?: number
}

class SearchRepo {
  constructor(private db: DB) {}

  deleteVec(messageId: MessageId): void {
    this.db.prepare(`DELETE FROM message_vec WHERE message_id = ?`).run(messageId)
    this.db.prepare(`DELETE FROM message_vec_meta WHERE message_id = ?`).run(messageId)
  }

  /**
   * Free-text keyword search over the external-content FTS5 index. The FTS table is keyed by
   * messages.rowid (content_rowid), so we join it back to messages.id to return canonical ids.
   * `restrictTo`, when provided, scopes the match to a pre-computed candidate id set (the structured
   * filters) so FTS ranking only fuses over rows that satisfy the operators.
   */
  ftsSearch(
    query: string,
    limit: number,
    restrictTo?: ReadonlySet<string>
  ): Array<{ messageId: MessageId; score: number }> {
    const match = sanitizeFtsQuery(query)
    if (!match) return []
    const rows = this.db
      .prepare(
        `SELECT m.id AS message_id, bm25(messages_fts) AS score
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
         WHERE messages_fts MATCH ? ORDER BY score LIMIT ?`
      )
      .all(match, restrictTo ? limit * 4 : limit) as Array<{ message_id: string; score: number }>
    const filtered = restrictTo ? rows.filter((r) => restrictTo.has(r.message_id)) : rows
    return filtered.slice(0, limit).map((r) => ({ messageId: asMessageId(r.message_id), score: r.score }))
  }

  /**
   * Exact match count for the free-text path: the number of DISTINCT messages whose FTS index matches
   * `query`, intersected with the structured-filter candidate set (`restrictTo`) and account scope.
   * Mirrors ftsSearch's WHERE/JOIN exactly (same MATCH, same messages join) but COUNTs the full match
   * set with no limit/offset, so the UI can report an exhaustive total + derive hasMore. When filters
   * are active the caller passes the pre-computed candidate set (which already encodes account scope),
   * so we intersect in JS to reuse it and avoid a second filter scan; otherwise we scope by account in
   * SQL. Returns 0 for an empty/unsanitizable query (mirrors ftsSearch returning []).
   */
  ftsMatchCount(query: string, accountIds?: AccountId[], restrictTo?: ReadonlySet<string>): number {
    const match = sanitizeFtsQuery(query)
    if (!match) return 0
    if (restrictTo) {
      // Candidate set already encodes the structured filters + account scope; just intersect the
      // distinct FTS-matched ids against it (the candidate set is bounded by the filters, so this
      // scans only the matched rows, not the whole table).
      const rows = this.db
        .prepare(
          `SELECT DISTINCT m.id AS id
           FROM messages_fts
           JOIN messages m ON m.rowid = messages_fts.rowid
           WHERE messages_fts MATCH ?`
        )
        .all(match) as Array<{ id: string }>
      let n = 0
      for (const r of rows) if (restrictTo.has(r.id)) n++
      return n
    }
    const params: unknown[] = [match]
    let where = ''
    if (accountIds && accountIds.length > 0) {
      where = ` AND m.account_id IN (${accountIds.map(() => '?').join(',')})`
      params.push(...accountIds)
    }
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT m.id) AS n
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
         WHERE messages_fts MATCH ?${where}`
      )
      .get(...params) as { n: number }
    return row.n
  }

  /**
   * Resolve the candidate messageId set for a set of structured filters (operators), honoring account
   * scoping. This is the SQL WHERE half of operator-aware search: text-driven ranking is then fused
   * over (or, for pure-filter queries, this set is returned directly ordered by date). Returns the
   * full ordered id list (newest first) so callers can both rank-restrict and page/total over it.
   */
  filterCandidates(filters: SearchFilterCriteria, accountIds?: AccountId[]): MessageId[] {
    const { sql, params } = this.buildFilterWhere(filters, accountIds)
    const rows = this.db
      .prepare(`SELECT m.id FROM messages m ${sql} ORDER BY m.date DESC`)
      .all(...params) as Array<{ id: string }>
    return rows.map((r) => asMessageId(r.id))
  }

  /**
   * Compose the WHERE clause + bound params for the structured filters. `has:attachment` depends on
   * attachment metadata being present in messages.attachments_json (it is, populated on upsert). The
   * `label` operator joins message_labels -> labels by case-insensitive name. Date bounds: before is
   * exclusive (`< before`), after inclusive (`>= after`).
   */
  private buildFilterWhere(
    filters: SearchFilterCriteria,
    accountIds?: AccountId[]
  ): { sql: string; params: unknown[] } {
    const where: string[] = []
    const params: unknown[] = []

    if (accountIds && accountIds.length > 0) {
      where.push(`m.account_id IN (${accountIds.map(() => '?').join(',')})`)
      params.push(...accountIds)
    }
    if (filters.from !== undefined) {
      where.push(`lower(m.from_json) LIKE ?`)
      params.push(`%${filters.from.toLowerCase()}%`)
    }
    if (filters.to !== undefined) {
      where.push(`(lower(m.to_json) LIKE ? OR lower(m.cc_json) LIKE ?)`)
      params.push(`%${filters.to.toLowerCase()}%`, `%${filters.to.toLowerCase()}%`)
    }
    if (filters.subject !== undefined) {
      where.push(`lower(m.subject) LIKE ?`)
      params.push(`%${filters.subject.toLowerCase()}%`)
    }
    if (filters.folder !== undefined) {
      where.push(`m.folder = ?`)
      params.push(filters.folder)
    }
    if (filters.isUnread === true) where.push(`m.is_read = 0`)
    if (filters.isStarred === true) where.push(`m.is_starred = 1`)
    if (filters.hasAttachment === true) {
      // attachments_json is a JSON array; an empty mailbox stores '[]'. json_array_length is exact.
      where.push(`json_array_length(m.attachments_json) > 0`)
    }
    if (filters.before !== undefined) {
      where.push(`m.date < ?`)
      params.push(filters.before)
    }
    if (filters.after !== undefined) {
      where.push(`m.date >= ?`)
      params.push(filters.after)
    }
    if (filters.label !== undefined) {
      where.push(
        `EXISTS (SELECT 1 FROM message_labels ml JOIN labels l ON l.id = ml.label_id
                 WHERE ml.message_id = m.id AND lower(l.name) = ?)`
      )
      params.push(filters.label.toLowerCase())
    }

    const sql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    return { sql, params }
  }

  /**
   * Store a vector tagged with the backend + dim that produced it. The provenance lets us detect a
   * backend switch (hash <-> transformers) at startup and re-embed, so mismatched vectors never
   * pollute one index. Caller passes the active backend/dim from AI capabilities.
   */
  upsertVec(messageId: MessageId, embedding: number[], backend: EmbedBackend, embedDim: number): void {
    this.db.prepare(`DELETE FROM message_vec WHERE message_id = ?`).run(messageId)
    this.db
      .prepare(`INSERT INTO message_vec (message_id, embedding) VALUES (?, ?)`)
      .run(messageId, JSON.stringify(embedding))
    this.db
      .prepare(
        `INSERT INTO message_vec_meta (message_id, backend, embed_dim) VALUES (?, ?, ?)
         ON CONFLICT(message_id) DO UPDATE SET backend=excluded.backend, embed_dim=excluded.embed_dim`
      )
      .run(messageId, backend, embedDim)
  }

  vecSearch(embedding: number[], limit: number): Array<{ messageId: MessageId; distance: number }> {
    const rows = this.db
      .prepare(
        `SELECT message_id, distance FROM message_vec
         WHERE embedding MATCH ? ORDER BY distance LIMIT ?`
      )
      .all(JSON.stringify(embedding), limit) as Array<{ message_id: string; distance: number }>
    return rows.map((r) => ({ messageId: asMessageId(r.message_id), distance: r.distance }))
  }

  /**
   * The {backend, embedDim, scheme} the vec index was last (re)built with, or null on a fresh DB.
   * `scheme` is the prefix/cleaning scheme version; legacy rows (pre-scheme column) read back as 0.
   */
  getEmbedState(): { backend: EmbedBackend; embedDim: number; scheme: number } | null {
    const r = this.db
      .prepare(`SELECT backend, embed_dim, embed_scheme FROM embed_state WHERE id = 1`)
      .get() as
      | { backend: string | null; embed_dim: number | null; embed_scheme: number | null }
      | undefined
    if (!r || !r.backend || r.embed_dim == null) return null
    return { backend: r.backend as EmbedBackend, embedDim: r.embed_dim, scheme: r.embed_scheme ?? 0 }
  }

  private setEmbedState(backend: EmbedBackend, embedDim: number, scheme: number): void {
    this.db
      .prepare(
        `INSERT INTO embed_state (id, backend, embed_dim, embed_scheme) VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET backend=excluded.backend, embed_dim=excluded.embed_dim,
           embed_scheme=excluded.embed_scheme`
      )
      .run(backend, embedDim, scheme)
  }

  /**
   * Reconcile the vec index with the live embedding backend/dim/scheme. If any differs from what's
   * indexed (backend swap, dim change, OR a prefix/cleaning scheme bump), DROP + recreate message_vec
   * at the new dim, clear provenance, reset every message's has_embedding flag so the indexer re-embeds
   * (resumable, low-priority), and persist the new active state. The scheme is included because the
   * vectors' geometry depends on the doc/query prefixes and body-cleaning — mixing scheme versions in
   * one index corrupts similarity. Returns true if a rebuild happened. Caller runs this in a tx.
   */
  reconcileEmbedBackend(backend: EmbedBackend, embedDim: number, scheme: number): boolean {
    const cur = this.getEmbedState()
    if (cur && cur.backend === backend && cur.embedDim === embedDim && cur.scheme === scheme)
      return false

    this.db.exec(`DROP TABLE IF EXISTS message_vec;`)
    this.db.exec(
      `CREATE VIRTUAL TABLE message_vec USING vec0(
         message_id TEXT PRIMARY KEY,
         embedding float[${embedDim}]
       );`
    )
    this.db.exec(`DELETE FROM message_vec_meta;`)
    this.db.exec(`UPDATE messages SET has_embedding = 0;`)
    this.setEmbedState(backend, embedDim, scheme)
    return true
  }
}

export interface CreateReminderInput {
  title: string
  note?: string | null
  kind: ReminderKind
  dueAt: number
  messageId?: MessageId | null
  threadId?: ThreadId | null
}

class RemindersRepo {
  constructor(private db: DB) {}

  create(input: CreateReminderInput): Reminder {
    const r: Reminder = {
      id: ulid(),
      title: input.title,
      note: input.note ?? null,
      kind: input.kind,
      dueAt: input.dueAt,
      status: 'pending',
      firedAt: null,
      messageId: input.messageId ?? null,
      threadId: input.threadId ?? null,
      createdAt: Date.now()
    }
    this.db
      .prepare(
        `INSERT INTO reminders (id, title, note, kind, due_at, status, fired_at, message_id, thread_id, created_at)
         VALUES (@id, @title, @note, @kind, @dueAt, @status, @firedAt, @messageId, @threadId, @createdAt)`
      )
      .run(r)
    return r
  }

  list(status?: ReminderStatus): Reminder[] {
    const rows = (
      status
        ? this.db.prepare(`SELECT * FROM reminders WHERE status = ? ORDER BY due_at`).all(status)
        : this.db.prepare(`SELECT * FROM reminders ORDER BY due_at`).all()
    ) as ReminderRow[]
    return rows.map(mapReminder)
  }

  /**
   * Reminders that should fire on this sweep: pending, due, and not already fired. A fired one-shot
   * reminder has fired_at set so it leaves the due set and never re-fires (fixes the re-fire bug).
   */
  listDue(now: number): Reminder[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM reminders
         WHERE status = 'pending' AND fired_at IS NULL AND due_at <= ?
         ORDER BY due_at`
      )
      .all(now) as ReminderRow[]
    return rows.map(mapReminder)
  }

  /** Stamp a reminder as fired so it drops out of the due set. Idempotent. */
  markFired(id: string, firedAt: number = Date.now()): void {
    this.db.prepare(`UPDATE reminders SET fired_at = ? WHERE id = ?`).run(firedAt, id)
  }

  setStatus(id: string, status: ReminderStatus): void {
    this.db.prepare(`UPDATE reminders SET status = ? WHERE id = ?`).run(status, id)
  }

  /** Re-arm a reminder for a new due time: clears fired_at so it can fire again at untilMs. */
  snooze(id: string, untilMs: number): void {
    this.db
      .prepare(`UPDATE reminders SET due_at = ?, status = 'pending', fired_at = NULL WHERE id = ?`)
      .run(untilMs, id)
  }
}

class NudgesRepo {
  constructor(private db: DB) {}

  /**
   * Insert a nudge, deduped by dedupeKey so the same live condition doesn't nag repeatedly. The
   * existence check is SCOPED to ACTIVE (non-dismissed) rows: once a nudge is dismissed it no longer
   * blocks re-raising the same key on a NEW triggering event (fixes the permanent-dedupe bug).
   */
  upsert(input: {
    kind: NudgeKind
    title: string
    detail: string
    dedupeKey: string
    messageId?: MessageId | null
    threadId?: ThreadId | null
  }): Nudge | null {
    const existing = this.db
      .prepare(`SELECT id FROM nudges WHERE dedupe_key = ? AND dismissed = 0`)
      .get(input.dedupeKey) as { id: string } | undefined
    if (existing) return null

    const n: Nudge = {
      id: ulid(),
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      messageId: input.messageId ?? null,
      threadId: input.threadId ?? null,
      createdAt: Date.now(),
      dismissed: false
    }
    this.db
      .prepare(
        `INSERT INTO nudges (id, kind, title, detail, message_id, thread_id, created_at, dismissed, dedupe_key)
         VALUES (@id, @kind, @title, @detail, @messageId, @threadId, @createdAt, 0, @dedupeKey)`
      )
      .run({ ...n, dedupeKey: input.dedupeKey })
    return n
  }

  listActive(): Nudge[] {
    const rows = this.db
      .prepare(`SELECT * FROM nudges WHERE dismissed = 0 ORDER BY created_at DESC`)
      .all() as NudgeRow[]
    return rows.map(mapNudge)
  }

  dismiss(id: string): void {
    this.db.prepare(`UPDATE nudges SET dismissed = 1 WHERE id = ?`).run(id)
  }
}

interface SessionRow {
  id: string
  title: string
  group_id: string | null
  goal: string
  created_at: number
  updated_at: number
  transcript: string
}

interface SessionGroupRow {
  id: string
  name: string
  sort_order: number
  created_at: number
}

/**
 * Persisted Companion agent sessions + their manual groups. Each session stores the goal its last run
 * started with and the full streamed transcript (AgentEvent[] as JSON), appended event-by-event as a
 * run executes, so the Companion tab can list and re-open prior conversations across restarts. List
 * reads drop the transcript (SessionSummary) to keep the sidebar cheap; getSession hydrates it.
 */
class SessionsRepo {
  constructor(private db: DB) {}

  /** Sidebar listing: every session newest-activity first, WITHOUT the heavy transcript column. */
  listSessions(): SessionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, group_id, goal, created_at, updated_at FROM agent_sessions ORDER BY updated_at DESC`
      )
      .all() as Array<Omit<SessionRow, 'transcript'>>
    return rows.map((r) => this.mapSummary(r))
  }

  /** Manual groups in display order (explicit sort_order, then creation order as a tiebreak). */
  listGroups(): SessionGroup[] {
    const rows = this.db
      .prepare(`SELECT * FROM agent_session_groups ORDER BY sort_order, created_at`)
      .all() as SessionGroupRow[]
    return rows.map((r) => this.mapGroup(r))
  }

  /** Full session including its parsed transcript (AgentEvent[]), or null if unknown. */
  getSession(id: string): AgentSession | null {
    const r = this.db.prepare(`SELECT * FROM agent_sessions WHERE id = ?`).get(id) as
      | SessionRow
      | undefined
    if (!r) return null
    return { ...this.mapSummary(r), transcript: p<AgentEvent[]>(r.transcript, []) }
  }

  create(input: { title: string; goal?: string; groupId?: string | null }): AgentSession {
    const now = Date.now()
    const s: AgentSession = {
      id: ulid(),
      title: input.title,
      groupId: input.groupId ?? null,
      goal: input.goal ?? '',
      createdAt: now,
      updatedAt: now,
      transcript: []
    }
    this.db
      .prepare(
        `INSERT INTO agent_sessions (id, title, group_id, goal, created_at, updated_at, transcript)
         VALUES (@id, @title, @groupId, @goal, @createdAt, @updatedAt, '[]')`
      )
      .run({
        id: s.id,
        title: s.title,
        groupId: s.groupId,
        goal: s.goal,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
      })
    return s
  }

  renameSession(id: string, title: string): void {
    this.db
      .prepare(`UPDATE agent_sessions SET title = ?, updated_at = ? WHERE id = ?`)
      .run(title, Date.now(), id)
  }

  deleteSession(id: string): void {
    this.db.prepare(`DELETE FROM agent_sessions WHERE id = ?`).run(id)
  }

  /** Move a session into a manual group (null = ungrouped). */
  moveSession(id: string, groupId: string | null): void {
    this.db
      .prepare(`UPDATE agent_sessions SET group_id = ?, updated_at = ? WHERE id = ?`)
      .run(groupId, Date.now(), id)
  }

  /**
   * Append one streamed AgentEvent to a session's transcript and bump updated_at. Read-modify-write
   * under the caller's single-writer tx: parse the stored JSON array, push, write back. A simple,
   * correct approach (the transcript stays small and writes are serialized).
   */
  appendEvent(id: string, event: AgentEvent): void {
    const r = this.db.prepare(`SELECT transcript FROM agent_sessions WHERE id = ?`).get(id) as
      | { transcript: string }
      | undefined
    if (!r) return
    const transcript = p<AgentEvent[]>(r.transcript, [])
    transcript.push(event)
    this.db
      .prepare(`UPDATE agent_sessions SET transcript = ?, updated_at = ? WHERE id = ?`)
      .run(j(transcript), Date.now(), id)
  }

  /** Record the goal + title a run started this session with (the run loop stamps this on kickoff). */
  setGoalAndTitle(id: string, goal: string, title: string): void {
    this.db
      .prepare(`UPDATE agent_sessions SET goal = ?, title = ?, updated_at = ? WHERE id = ?`)
      .run(goal, title, Date.now(), id)
  }

  /** Create a manual group at the end of the list (sort_order = max+1). */
  createGroup(name: string): SessionGroup {
    const max = this.db
      .prepare(`SELECT COALESCE(MAX(sort_order), -1) AS m FROM agent_session_groups`)
      .get() as { m: number }
    const g: SessionGroup = {
      id: ulid(),
      name,
      sortOrder: max.m + 1,
      createdAt: Date.now()
    }
    this.db
      .prepare(
        `INSERT INTO agent_session_groups (id, name, sort_order, created_at)
         VALUES (@id, @name, @sortOrder, @createdAt)`
      )
      .run(g)
    return g
  }

  renameGroup(id: string, name: string): void {
    this.db.prepare(`UPDATE agent_session_groups SET name = ? WHERE id = ?`).run(name, id)
  }

  /** Delete a manual group. Its sessions fall back to ungrouped via the ON DELETE SET NULL FK. */
  deleteGroup(id: string): void {
    this.db.prepare(`DELETE FROM agent_session_groups WHERE id = ?`).run(id)
  }

  private mapSummary(r: Omit<SessionRow, 'transcript'>): SessionSummary {
    return {
      id: r.id,
      title: r.title,
      groupId: r.group_id,
      goal: r.goal,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  private mapGroup(r: SessionGroupRow): SessionGroup {
    return { id: r.id, name: r.name, sortOrder: r.sort_order, createdAt: r.created_at }
  }
}

export interface UpsertDraftInput {
  /** omit to create a new draft (id is generated); pass to update in place */
  id?: string
  accountId: AccountId
  providerDraftId?: string | null
  mode?: DraftMode
  threadId?: ThreadId | null
  inReplyToMessageId?: MessageId | null
  to: EmailAddress[]
  cc?: EmailAddress[]
  bcc?: EmailAddress[]
  subject: string
  bodyText: string
  bodyHtml?: string | null
  attachments?: Attachment[]
}

class DraftsRepo {
  constructor(private db: DB) {}

  /** Create or update a draft. Returns the persisted canonical Draft. */
  upsert(input: UpsertDraftInput): Draft {
    const now = Date.now()
    const existing = input.id
      ? (this.db.prepare(`SELECT * FROM drafts WHERE id = ?`).get(input.id) as DraftRow | undefined)
      : undefined
    const id = input.id ?? ulid()
    const row = {
      id,
      accountId: input.accountId,
      providerDraftId: input.providerDraftId ?? existing?.provider_draft_id ?? null,
      mode: input.mode ?? (existing?.mode as DraftMode | undefined) ?? 'new',
      threadId: input.threadId ?? existing?.thread_id ?? null,
      inReplyToMessageId: input.inReplyToMessageId ?? existing?.in_reply_to_message_id ?? null,
      toJson: j(input.to),
      ccJson: j(input.cc ?? []),
      bccJson: j(input.bcc ?? []),
      subject: input.subject,
      bodyText: input.bodyText,
      bodyHtml: input.bodyHtml ?? null,
      attachments: j(input.attachments ?? []),
      updatedAt: now,
      createdAt: existing?.created_at ?? now
    }
    this.db
      .prepare(
        `INSERT INTO drafts (id, account_id, provider_draft_id, mode, thread_id, in_reply_to_message_id,
           to_json, cc_json, bcc_json, subject, body_text, body_html, attachments_json, updated_at, created_at)
         VALUES (@id, @accountId, @providerDraftId, @mode, @threadId, @inReplyToMessageId,
           @toJson, @ccJson, @bccJson, @subject, @bodyText, @bodyHtml, @attachments, @updatedAt, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           provider_draft_id=excluded.provider_draft_id, mode=excluded.mode, thread_id=excluded.thread_id,
           in_reply_to_message_id=excluded.in_reply_to_message_id, to_json=excluded.to_json,
           cc_json=excluded.cc_json, bcc_json=excluded.bcc_json, subject=excluded.subject,
           body_text=excluded.body_text, body_html=excluded.body_html, attachments_json=excluded.attachments_json,
           updated_at=excluded.updated_at`
      )
      .run(row)
    return this.hydrate(this.db.prepare(`SELECT * FROM drafts WHERE id = ?`).get(id) as DraftRow)
  }

  /** Persist only the provider draft id, leaving every other field untouched. */
  setProviderDraftId(id: string, providerDraftId: string): void {
    this.db
      .prepare(`UPDATE drafts SET provider_draft_id = ?, updated_at = ? WHERE id = ?`)
      .run(providerDraftId, Date.now(), id)
  }

  get(id: string): Draft | null {
    const r = this.db.prepare(`SELECT * FROM drafts WHERE id = ?`).get(id) as DraftRow | undefined
    return r ? this.hydrate(r) : null
  }

  listByAccount(accountId: AccountId): Draft[] {
    const rows = this.db
      .prepare(`SELECT * FROM drafts WHERE account_id = ? ORDER BY updated_at DESC`)
      .all(accountId) as DraftRow[]
    return rows.map((r) => this.hydrate(r))
  }

  delete(id: string): void {
    this.db.prepare(`DELETE FROM drafts WHERE id = ?`).run(id)
  }

  private hydrate(r: DraftRow): Draft {
    return {
      id: r.id,
      accountId: asAccountId(r.account_id),
      providerDraftId: r.provider_draft_id,
      mode: r.mode as DraftMode,
      threadId: r.thread_id ? asThreadId(r.thread_id) : null,
      inReplyToMessageId: r.in_reply_to_message_id ? asMessageId(r.in_reply_to_message_id) : null,
      to: p<EmailAddress[]>(r.to_json, []),
      cc: p<EmailAddress[]>(r.cc_json, []),
      bcc: p<EmailAddress[]>(r.bcc_json, []),
      subject: r.subject,
      bodyText: r.body_text,
      bodyHtml: r.body_html,
      attachments: p<Attachment[]>(r.attachments_json, []),
      updatedAt: r.updated_at,
      createdAt: r.created_at
    }
  }
}

export type OutboxStatus = 'queued' | 'sending' | 'sent' | 'failed'

export interface OutboxItem {
  id: string
  accountId: AccountId
  draftId: string | null
  payload: SendInput
  status: OutboxStatus
  attempts: number
  lastError: string | null
  nextAttemptAt: number
  createdAt: number
}

/** Durable send queue: survives restart, enables retry with backoff. */
class OutboxRepo {
  constructor(private db: DB) {}

  /** Enqueue a send. Returns the persisted item id. */
  enqueue(input: {
    accountId: AccountId
    draftId?: string | null
    payload: SendInput
    nextAttemptAt?: number
  }): string {
    const id = ulid()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO outbox (id, account_id, draft_id, payload_json, status, attempts, last_error, next_attempt_at, created_at)
         VALUES (@id, @accountId, @draftId, @payload, 'queued', 0, NULL, @nextAttemptAt, @createdAt)`
      )
      .run({
        id,
        accountId: input.accountId,
        draftId: input.draftId ?? null,
        payload: j(input.payload),
        nextAttemptAt: input.nextAttemptAt ?? now,
        createdAt: now
      })
    return id
  }

  /**
   * Atomically claim the oldest queued item whose next_attempt_at is due, flipping it to 'sending'
   * and bumping attempts. Returns null if nothing is ready. Single-writer makes the select+update safe.
   */
  claimNext(now: number = Date.now()): OutboxItem | null {
    const r = this.db
      .prepare(
        `SELECT * FROM outbox WHERE status = 'queued' AND next_attempt_at <= ?
         ORDER BY next_attempt_at ASC LIMIT 1`
      )
      .get(now) as OutboxRow | undefined
    if (!r) return null
    this.db
      .prepare(`UPDATE outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ?`)
      .run(r.id)
    return this.hydrate({ ...r, status: 'sending', attempts: r.attempts + 1 })
  }

  markSent(id: string): void {
    this.db.prepare(`UPDATE outbox SET status = 'sent', last_error = NULL WHERE id = ?`).run(id)
  }

  /** Mark failed; if nextAttemptAt is given, requeue for retry, else leave terminally failed. */
  markFailed(id: string, error: string, nextAttemptAt?: number): void {
    if (nextAttemptAt !== undefined) {
      this.db
        .prepare(`UPDATE outbox SET status = 'queued', last_error = ?, next_attempt_at = ? WHERE id = ?`)
        .run(error, nextAttemptAt, id)
    } else {
      this.db.prepare(`UPDATE outbox SET status = 'failed', last_error = ? WHERE id = ?`).run(error, id)
    }
  }

  /**
   * Recover rows orphaned by a crash between claimNext() (flip to 'sending') and markSent/markFailed:
   * such rows are stuck in 'sending' and claimNext only sees 'queued', so they'd never retry. Requeue
   * them as due now. Run once at startup before the first drain. Returns the number of rows recovered.
   */
  requeueStuck(now: number = Date.now()): number {
    return this.db
      .prepare(`UPDATE outbox SET status = 'queued', next_attempt_at = ? WHERE status = 'sending'`)
      .run(now).changes
  }

  list(status?: OutboxStatus): OutboxItem[] {
    const rows = (
      status
        ? this.db.prepare(`SELECT * FROM outbox WHERE status = ? ORDER BY created_at`).all(status)
        : this.db.prepare(`SELECT * FROM outbox ORDER BY created_at`).all()
    ) as OutboxRow[]
    return rows.map((r) => this.hydrate(r))
  }

  /**
   * Prune terminal rows so the table can't grow unbounded: delete 'sent' rows older than
   * `sentTtlMs`, and keep only the newest `failedKeep` 'failed' rows (oldest beyond the cap are
   * dropped). Never touches 'queued'/'sending' (in-flight work). Returns the number of rows removed.
   * (There is no sent_at column; created_at is the row's send-time proxy — outbox rows are created at
   * enqueue and reach 'sent' shortly after, so created_at is a safe lower bound for the sent age.)
   */
  pruneTerminal(
    sentTtlMs: number = 24 * 3600_000,
    failedKeep: number = 50,
    now: number = Date.now()
  ): number {
    const sent = this.db
      .prepare(`DELETE FROM outbox WHERE status = 'sent' AND created_at < ?`)
      .run(now - sentTtlMs)
    const failed = this.db
      .prepare(
        `DELETE FROM outbox WHERE status = 'failed' AND id NOT IN (
           SELECT id FROM outbox WHERE status = 'failed' ORDER BY created_at DESC LIMIT ?
         )`
      )
      .run(failedKeep)
    return sent.changes + failed.changes
  }

  private hydrate(r: OutboxRow): OutboxItem {
    return {
      id: r.id,
      accountId: asAccountId(r.account_id),
      draftId: r.draft_id,
      payload: p<SendInput>(r.payload_json, { to: [], subject: '', bodyText: '' }),
      status: r.status as OutboxStatus,
      attempts: r.attempts,
      lastError: r.last_error,
      nextAttemptAt: r.next_attempt_at,
      createdAt: r.created_at
    }
  }
}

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

function mapReminder(r: ReminderRow): Reminder {
  return {
    id: r.id,
    title: r.title,
    note: r.note,
    kind: r.kind as ReminderKind,
    dueAt: r.due_at,
    status: r.status as ReminderStatus,
    firedAt: r.fired_at,
    messageId: r.message_id ? asMessageId(r.message_id) : null,
    threadId: r.thread_id ? asThreadId(r.thread_id) : null,
    createdAt: r.created_at
  }
}

function mapNudge(r: NudgeRow): Nudge {
  return {
    id: r.id,
    kind: r.kind as NudgeKind,
    title: r.title,
    detail: r.detail,
    messageId: r.message_id ? asMessageId(r.message_id) : null,
    threadId: r.thread_id ? asThreadId(r.thread_id) : null,
    createdAt: r.created_at,
    dismissed: !!r.dismissed
  }
}

/** FTS5 MATCH is picky about punctuation; turn a free-text query into a safe OR-of-prefixes. */
function sanitizeFtsQuery(q: string): string {
  const terms = q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1)
  if (terms.length === 0) return ''
  return terms.map((t) => `${t}*`).join(' OR ')
}

// ---- raw row shapes (snake_case) ----
interface AccountRow {
  id: string
  kind: string
  family: string
  email: string
  display_name: string
  aliases: string
  signature: string | null
  created_at: number
}
interface ThreadRow {
  id: string
  account_id: string
  provider_thread_id: string
  subject: string
  participants: string
  last_date: number
  message_count: number
  unread_count: number
  snippet: string
  snooze_until: number | null
}
interface MessageRow {
  id: string
  account_id: string
  thread_id: string
  provider_id: string
  internet_message_id: string | null
  from_json: string
  to_json: string
  cc_json: string
  subject: string
  snippet: string
  body_text: string
  body_html: string | null
  date: number
  is_read: number
  is_starred: number
  folder: string
  attachments_json: string
  has_embedding: number
}
interface LabelRow {
  id: string
  account_id: string | null
  name: string
  kind: string
  color: string | null
  well_known: string | null
  description: string | null
  sort_order: number
  builtin: number
}
interface SyncStateRow {
  account_id: string
  cursor: string | null
  phase: string
  page_token: string | null
  last_synced_at: number | null
  mailbox_version: number
}
interface ReminderRow {
  id: string
  title: string
  note: string | null
  kind: string
  due_at: number
  status: string
  fired_at: number | null
  message_id: string | null
  thread_id: string | null
  created_at: number
}
interface NudgeRow {
  id: string
  kind: string
  title: string
  detail: string
  message_id: string | null
  thread_id: string | null
  created_at: number
  dismissed: number
}
interface DraftRow {
  id: string
  account_id: string
  provider_draft_id: string | null
  mode: string
  thread_id: string | null
  in_reply_to_message_id: string | null
  to_json: string
  cc_json: string
  bcc_json: string
  subject: string
  body_text: string
  body_html: string | null
  attachments_json: string
  updated_at: number
  created_at: number
}
interface OutboxRow {
  id: string
  account_id: string
  draft_id: string | null
  payload_json: string
  status: string
  attempts: number
  last_error: string | null
  next_attempt_at: number
  created_at: number
}
