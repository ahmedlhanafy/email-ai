import type { DB } from '../db'
import {
  newLabelId,
  asAccountId,
  asLabelId,
  type AccountId,
  type MessageId,
  type LabelId
} from '@shared/domain/ids'
import {
  DEFAULT_AI_LABELS,
  OTHER_AI_LABEL_NAME,
  type AiLabelDef,
  type Label,
  type LabelKind,
  type LabelSource,
  type MessageLabel,
  type WellKnown
} from '@shared/domain/model'
import type { LabelRow } from './shared'

export class LabelsRepo {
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
