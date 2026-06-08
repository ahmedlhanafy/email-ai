import type { DB } from '../db'
import { asMessageId, type AccountId, type MessageId } from '@shared/domain/ids'
import type { EmbedBackend } from '@shared/domain/ai'
import { sanitizeFtsQuery } from './shared'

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

export class SearchRepo {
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
