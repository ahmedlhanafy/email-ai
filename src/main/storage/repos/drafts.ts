import { ulid } from 'ulid'
import type { DB } from '../db'
import {
  asAccountId,
  asMessageId,
  asThreadId,
  type AccountId,
  type MessageId,
  type ThreadId
} from '@shared/domain/ids'
import {
  type Attachment,
  type Draft,
  type DraftMode,
  type EmailAddress
} from '@shared/domain/model'
import { j, p, type DraftRow } from './shared'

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

export class DraftsRepo {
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
