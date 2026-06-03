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
  AI_LABELS,
  AI_LABEL_COLORS,
  familyOf,
  type Account,
  type Attachment,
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

export interface SyncStateDTO {
  accountId: AccountId
  cursor: string | null
  phase: string
  pageToken: string | null
  lastSyncedAt: number | null
  mailboxVersion: number
}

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

  constructor(readonly db: DB) {
    this.accounts = new AccountsRepo(db)
    this.threads = new ThreadsRepo(db)
    this.labels = new LabelsRepo(db)
    this.search = new SearchRepo(db)
    this.messages = new MessagesRepo(db, this.threads, this.labels, this.search)
    this.syncState = new SyncStateRepo(db)
    this.reminders = new RemindersRepo(db)
    this.nudges = new NudgesRepo(db)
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
        `INSERT INTO accounts (id, kind, family, email, display_name, aliases, created_at)
         VALUES (@id, @kind, @family, @email, @displayName, @aliases, @createdAt)
         ON CONFLICT(id) DO UPDATE SET
           kind=excluded.kind, family=excluded.family, email=excluded.email,
           display_name=excluded.display_name, aliases=excluded.aliases`
      )
      .run({
        id: a.id,
        kind: a.kind,
        family: a.family,
        email: a.email,
        displayName: a.displayName,
        aliases: j(a.aliases),
        createdAt: a.createdAt
      })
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
      createdAt: r.created_at
    }
  }
}

class ThreadsRepo {
  constructor(private db: DB) {}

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

  get(threadId: ThreadId): Thread | null {
    const r = this.db.prepare(`SELECT * FROM threads WHERE id = ?`).get(threadId) as ThreadRow | undefined
    return r ? this.map(r) : null
  }

  list(opts: {
    accountIds?: AccountId[]
    limit?: number
    offset?: number
    folder?: WellKnownFolder
  }): Thread[] {
    const limit = opts.limit ?? 100
    const offset = opts.offset ?? 0
    const conds: string[] = []
    const params: unknown[] = []
    if (opts.accountIds && opts.accountIds.length > 0) {
      conds.push(`t.account_id IN (${opts.accountIds.map(() => '?').join(',')})`)
      params.push(...opts.accountIds)
    }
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
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT t.* FROM threads t ${where} ORDER BY t.last_date DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as ThreadRow[]
    const threads = rows.map((r) => this.map(r))
    for (const t of threads) t.labels = this.labelsForThread(t.id)
    return threads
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
      labels: []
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

    const sender = input.from.name ? `${input.from.name} ${input.from.email}` : input.from.email
    this.search.upsertFts(id, input.subject, input.bodyText, sender)

    // Reconcile provider-sourced labels (folder + native categories) for this message.
    this.db.prepare(`DELETE FROM message_labels WHERE message_id=? AND source='provider'`).run(id)
    const folderLabelId = this.labels.ensureLabel({
      accountId: input.accountId,
      name: titleCase(input.folder),
      kind: 'folder',
      wellKnown: wellKnownOf(input.folder)
    })
    this.labels.assign(id, folderLabelId, 'provider')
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

  /** Messages with no AI-sourced label yet (for backfill labeling). */
  listUnlabeled(limit: number): MessageId[] {
    const rows = this.db
      .prepare(
        `SELECT m.id FROM messages m
         WHERE NOT EXISTS (
           SELECT 1 FROM message_labels ml WHERE ml.message_id = m.id AND ml.source = 'ai'
         )
         ORDER BY m.date DESC LIMIT ?`
      )
      .all(limit) as Array<{ id: string }>
    return rows.map((r) => asMessageId(r.id))
  }

  count(): number {
    return (this.db.prepare(`SELECT COUNT(*) as c FROM messages`).get() as { c: number }).c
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

  delete(id: MessageId): void {
    const r = this.db.prepare(`SELECT thread_id FROM messages WHERE id = ?`).get(id) as
      | { thread_id: string }
      | undefined
    this.db.prepare(`DELETE FROM messages WHERE id = ?`).run(id)
    this.search.deleteFts(id)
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

  ensureAiLabels(): void {
    for (const name of AI_LABELS) {
      this.ensureLabel({ accountId: null, name, kind: 'system', color: AI_LABEL_COLORS[name] })
    }
  }

  assign(messageId: MessageId, labelId: LabelId, source: LabelSource, confidence?: number): void {
    this.db
      .prepare(
        `INSERT INTO message_labels (message_id, label_id, source, confidence) VALUES (?, ?, ?, ?)
         ON CONFLICT(message_id, label_id, source) DO UPDATE SET confidence=excluded.confidence`
      )
      .run(messageId, labelId, source, confidence ?? null)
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
      wellKnown: r.well_known as WellKnown | null
    }))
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

class SearchRepo {
  constructor(private db: DB) {}

  upsertFts(messageId: MessageId, subject: string, body: string, sender: string): void {
    this.db.prepare(`DELETE FROM messages_fts WHERE message_id = ?`).run(messageId)
    this.db
      .prepare(`INSERT INTO messages_fts (message_id, subject, body, sender) VALUES (?, ?, ?, ?)`)
      .run(messageId, subject, body, sender)
  }

  deleteFts(messageId: MessageId): void {
    this.db.prepare(`DELETE FROM messages_fts WHERE message_id = ?`).run(messageId)
  }

  deleteVec(messageId: MessageId): void {
    this.db.prepare(`DELETE FROM message_vec WHERE message_id = ?`).run(messageId)
  }

  ftsSearch(query: string, limit: number): Array<{ messageId: MessageId; score: number }> {
    const match = sanitizeFtsQuery(query)
    if (!match) return []
    const rows = this.db
      .prepare(
        `SELECT message_id, bm25(messages_fts) AS score
         FROM messages_fts WHERE messages_fts MATCH ? ORDER BY score LIMIT ?`
      )
      .all(match, limit) as Array<{ message_id: string; score: number }>
    return rows.map((r) => ({ messageId: asMessageId(r.message_id), score: r.score }))
  }

  upsertVec(messageId: MessageId, embedding: number[]): void {
    this.db.prepare(`DELETE FROM message_vec WHERE message_id = ?`).run(messageId)
    this.db
      .prepare(`INSERT INTO message_vec (message_id, embedding) VALUES (?, ?)`)
      .run(messageId, JSON.stringify(embedding))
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
      messageId: input.messageId ?? null,
      threadId: input.threadId ?? null,
      createdAt: Date.now()
    }
    this.db
      .prepare(
        `INSERT INTO reminders (id, title, note, kind, due_at, status, message_id, thread_id, created_at)
         VALUES (@id, @title, @note, @kind, @dueAt, @status, @messageId, @threadId, @createdAt)`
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

  due(now: number): Reminder[] {
    const rows = this.db
      .prepare(`SELECT * FROM reminders WHERE status = 'pending' AND due_at <= ? ORDER BY due_at`)
      .all(now) as ReminderRow[]
    return rows.map(mapReminder)
  }

  setStatus(id: string, status: ReminderStatus): void {
    this.db.prepare(`UPDATE reminders SET status = ? WHERE id = ?`).run(status, id)
  }

  snooze(id: string, untilMs: number): void {
    this.db.prepare(`UPDATE reminders SET due_at = ?, status = 'pending' WHERE id = ?`).run(untilMs, id)
  }
}

class NudgesRepo {
  constructor(private db: DB) {}

  /** Insert a nudge; deduped by dedupeKey so the same condition doesn't nag repeatedly. */
  upsert(input: {
    kind: NudgeKind
    title: string
    detail: string
    dedupeKey: string
    messageId?: MessageId | null
    threadId?: ThreadId | null
  }): Nudge | null {
    const existing = this.db
      .prepare(`SELECT id FROM nudges WHERE dedupe_key = ?`)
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

function mapReminder(r: ReminderRow): Reminder {
  return {
    id: r.id,
    title: r.title,
    note: r.note,
    kind: r.kind as ReminderKind,
    dueAt: r.due_at,
    status: r.status as ReminderStatus,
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
