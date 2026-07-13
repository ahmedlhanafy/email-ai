import type { DB } from '../db'
import {
  newMessageId,
  asAccountId,
  asMessageId,
  asThreadId,
  asProviderMessageId,
  type AccountId,
  type MessageId,
  type ThreadId,
  type ProviderMessageId,
  type ProviderThreadId
} from '@shared/domain/ids'
import {
  type Attachment,
  type EmailAddress,
  type Message,
  type UnsubscribeInfo
} from '@shared/domain/model'
import type { ContactSuggestion } from '@shared/ipc/contract'
import { titleCase, wellKnownOf, j, p, type MessageRow } from './shared'
import { ThreadsRepo } from './threads'
import { LabelsRepo } from './labels'
import { SearchRepo } from './search'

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
  /** Parsed List-Unsubscribe metadata; omit/undefined when the message advertises no opt-out. */
  unsubscribe?: UnsubscribeInfo
}

export class MessagesRepo {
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
      attachments: j(input.attachments),
      unsubscribe: input.unsubscribe ? j(input.unsubscribe) : null
    }

    if (existing) {
      this.db
        .prepare(
          `UPDATE messages SET thread_id=@threadId, internet_message_id=@internetMessageId,
             from_json=@fromJson, to_json=@toJson, cc_json=@ccJson, subject=@subject, snippet=@snippet,
             body_text=@bodyText, body_html=@bodyHtml, date=@date, is_read=@isRead, is_starred=@isStarred,
             folder=@folder, attachments_json=@attachments, unsubscribe_json=@unsubscribe
           WHERE id=@id`
        )
        .run(row)
    } else {
      this.db
        .prepare(
          `INSERT INTO messages (id, account_id, thread_id, provider_id, internet_message_id,
             from_json, to_json, cc_json, subject, snippet, body_text, body_html, date,
             is_read, is_starred, folder, attachments_json, has_embedding, unsubscribe_json)
           VALUES (@id, @accountId, @threadId, @providerId, @internetMessageId,
             @fromJson, @toJson, @ccJson, @subject, @snippet, @bodyText, @bodyHtml, @date,
             @isRead, @isStarred, @folder, @attachments, 0, @unsubscribe)`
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

  listByThread(threadId: ThreadId, accountIds?: AccountId[]): Message[] {
    const params: unknown[] = [threadId]
    let accountClause = ''
    if (accountIds && accountIds.length > 0) {
      accountClause = ` AND account_id IN (${accountIds.map(() => '?').join(',')})`
      params.push(...accountIds)
    }
    const rows = this.db
      .prepare(`SELECT * FROM messages WHERE thread_id = ?${accountClause} ORDER BY date`)
      .all(...params) as MessageRow[]
    return rows.map((r) => this.hydrate(r))
  }

  /**
   * Messages received on/after `sinceMs` that advertise an opt-out (List-Unsubscribe present), newest
   * first, optionally scoped to `accountIds`. Backs the unsubscriber sub-agent's newsletter scan. Caps
   * at `limit` rows (default 500) so a wide window can't unbound the result.
   */
  listUnsubscribableSince(sinceMs: number, accountIds?: AccountId[], limit = 500): Message[] {
    const params: unknown[] = [sinceMs]
    let accountClause = ''
    if (accountIds && accountIds.length > 0) {
      accountClause = ` AND account_id IN (${accountIds.map(() => '?').join(',')})`
      params.push(...accountIds)
    }
    params.push(limit)
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
           WHERE unsubscribe_json IS NOT NULL AND date >= ?${accountClause}
           ORDER BY date DESC
           LIMIT ?`
      )
      .all(...params) as MessageRow[]
    return rows.map((r) => this.hydrate(r))
  }

  /**
   * Newsletter CANDIDATES received on/after `sinceMs`: messages that either already carry a parsed
   * List-Unsubscribe header OR whose HTML body merely mentions "unsubscribe", newest first, optionally
   * scoped to `accountIds`. Unlike `listUnsubscribableSince` (header-only), this also surfaces existing
   * mail that was synced before the header was captured. The caller resolves the actual opt-out link
   * from the body and may backfill it via `setUnsubscribe`. Caps at `limit` rows (default 1500).
   */
  listNewsletterCandidatesSince(
    sinceMs: number,
    accountIds?: AccountId[],
    limit = 1500
  ): Message[] {
    const params: unknown[] = [sinceMs]
    let accountClause = ''
    if (accountIds && accountIds.length > 0) {
      accountClause = ` AND account_id IN (${accountIds.map(() => '?').join(',')})`
      params.push(...accountIds)
    }
    params.push(limit)
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
           WHERE date >= ? AND (unsubscribe_json IS NOT NULL OR lower(body_html) LIKE '%unsubscribe%')${accountClause}
           ORDER BY date DESC
           LIMIT ?`
      )
      .all(...params) as MessageRow[]
    return rows.map((r) => this.hydrate(r))
  }

  /**
   * Lazily backfill parsed/derived unsubscribe metadata for a message (e.g. extracted from the HTML
   * body during a newsletter scan) so the execute path can act on it. This column isn't indexed, so no
   * FTS/threads recompute is needed.
   */
  setUnsubscribe(id: MessageId, info: UnsubscribeInfo): void {
    this.db
      .prepare(`UPDATE messages SET unsubscribe_json = @json WHERE id = @id`)
      .run({ id, json: j(info) })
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
      hasEmbedding: !!r.has_embedding,
      ...(r.unsubscribe_json
        ? { unsubscribe: p<UnsubscribeInfo>(r.unsubscribe_json, { oneClick: false }) }
        : {})
    }
  }
}
