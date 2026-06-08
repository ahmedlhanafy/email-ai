import type { AccountId, MessageId, ProviderMessageId, ProviderThreadId } from '@shared/domain/ids'
import type { Attachment, EmailAddress, ProviderKind, UnsubscribeInfo } from '@shared/domain/model'

/**
 * Opaque, branded delta anchor. Gmail's historyId and Graph's deltaLink both serialize into this.
 * Nobody outside a provider parses it.
 */
export type ProviderCursor = string & { readonly __brand: 'ProviderCursor' }
export const asCursor = (s: string): ProviderCursor => s as ProviderCursor

export interface ProviderAccountProfile {
  email: string
  displayName: string
  /** all addresses that count as "me" (send-as / aliases) */
  aliases: string[]
}

/**
 * Provider-native message shape produced by an adapter. NOTE: ids here are provider-native
 * (providerId / providerThreadId), never canonical. The sync engine maps these to canonical
 * ULIDs at the storage boundary.
 */
export interface NormalizedMessage {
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
  /** primary placement: a well-known folder name, or a provider folder/label name */
  folder: string
  /**
   * Secondary well-known folder placements beyond `folder`, for providers whose model lets a message
   * live in several folders at once (e.g. Gmail mail-to-self is in both SENT and INBOX). Optional;
   * defaults to none.
   */
  extraFolders?: string[]
  /** provider-native label names (Gmail labels / Graph categories) */
  labels: string[]
  attachments: Attachment[]
  /** Parsed List-Unsubscribe metadata (RFC 2369/8058); undefined when the message advertises no opt-out. */
  unsubscribe?: UnsubscribeInfo
}

export interface BackfillPage {
  messages: NormalizedMessage[]
  nextPageToken: string | null
  /**
   * Delta anchor captured at the START of backfill, returned on the final page so the sync engine
   * can persist it once backfill completes and switch to incremental.
   */
  cursor: ProviderCursor | null
}

export type ChangeKind = 'upsert' | 'delete'

export interface ProviderChange {
  kind: ChangeKind
  message?: NormalizedMessage
  providerId?: ProviderMessageId
}

export interface ChangesResult {
  changes: ProviderChange[]
  cursor: ProviderCursor
  /** cursor expired/invalid → caller must drop cursor and re-backfill */
  resyncRequired?: boolean
}

export interface SendAttachment {
  filename: string
  mimeType: string
  /** base64-encoded bytes */
  data: string
}

export interface SendInput {
  /** send-as alias to put in the From header; defaults to the account's primary address */
  from?: string
  to: EmailAddress[]
  cc?: EmailAddress[]
  bcc?: EmailAddress[]
  subject: string
  bodyText: string
  bodyHtml?: string
  attachments?: SendAttachment[]
  /** when replying, the provider thread to attach to */
  inReplyToThreadId?: ProviderThreadId
  /** canonical message id of the reply target — used to resolve In-Reply-To/References headers */
  inReplyToMessageId?: MessageId
  /**
   * Resolved internetMessageId (the RFC822 Message-ID header value, incl. angle brackets) of the
   * reply target. The handler resolves this from inReplyToMessageId before sending; providers put
   * it in the In-Reply-To header and append it to References.
   */
  inReplyToInternetMessageId?: string
  /**
   * Resolved References chain (ordered RFC822 Message-ID header values) for the reply target's
   * thread. The handler builds this from the parent's References + its Message-ID; providers emit
   * it verbatim as the References header.
   */
  referencesInternetMessageIds?: string[]
}

/**
 * The single interface mock + real adapters implement. The sync engine and write-back path touch
 * ONLY this interface and the factory. Push is signal-only; changesSince() is always source of truth.
 */
export interface MailProvider {
  readonly kind: ProviderKind
  readonly accountId: AccountId

  /**
   * Interactive authentication: acquire OAuth/tokens (opening the system browser as needed) and
   * persist them via the secret store, then resolve the account identity. This is the only method
   * that may require human interaction and live OAuth client creds. Overlaps connect() at the end
   * (it resolves identity), but unlike connect() it works on a not-yet-connected account.
   */
  signIn(): Promise<ProviderAccountProfile>

  /** Resolve account identity (email, aliases) from an existing token. Cheap; called at connect time. */
  connect(): Promise<ProviderAccountProfile>

  /** Paginated initial backfill (newest-first). */
  backfill(pageToken: string | null): Promise<BackfillPage>

  /** Incremental changes since an opaque cursor. */
  changesSince(cursor: ProviderCursor): Promise<ChangesResult>

  /** Subscribe to push signals (signal-only). Returns an unsubscribe fn. */
  watch(onSignal: () => void): () => void

  /** Fetch a single attachment's bytes from the provider. `attachmentId` is the provider-native id. */
  getAttachment(
    providerId: ProviderMessageId,
    attachmentId: string
  ): Promise<{ filename: string; mimeType: string; data: string /* base64 */ }>

  /**
   * Re-fetch a single message's parsed List-Unsubscribe metadata (RFC 2369/8058) live from the provider.
   * Used at unsubscribe time to recover the `oneClick` flag (the header isn't stored for older mail), so
   * a sender that supports RFC 8058 can be opted out with a silent POST instead of opening a web page.
   * Returns undefined when the message advertises no header-based opt-out.
   */
  getUnsubscribe(providerId: ProviderMessageId): Promise<UnsubscribeInfo | undefined>

  // ---- write-back ----
  setFlags(providerId: ProviderMessageId, flags: { isRead?: boolean; isStarred?: boolean }): Promise<void>
  modifyLabels(providerId: ProviderMessageId, add: string[], remove: string[]): Promise<void>
  move(providerId: ProviderMessageId, folder: string): Promise<void>
  /**
   * Move a message to the provider's trash (recoverable). Distinct from move()/delete: Gmail has a
   * dedicated trash endpoint and Graph routes through the DeletedItems folder.
   */
  trash(providerId: ProviderMessageId): Promise<void>
  /** Permanently delete a message (not recoverable). Gmail messages.delete / Graph DELETE /messages/{id}. */
  deletePermanently(providerId: ProviderMessageId): Promise<void>
  send(input: SendInput): Promise<void>

  // ---- drafts (synced to the provider) ----
  /** Create a provider-side draft from the compose payload. Returns its provider-native id. */
  createDraft(input: SendInput): Promise<{ providerDraftId: string }>
  /** Overwrite an existing provider draft with the latest compose payload. */
  updateDraft(providerDraftId: string, input: SendInput): Promise<void>
  /** Delete a provider draft (e.g. on discard). */
  deleteDraft(providerDraftId: string): Promise<void>
  /** Send a previously-created provider draft (used when sending a saved draft). */
  sendDraft(providerDraftId: string): Promise<void>

  /** Release timers / connections. */
  dispose(): void
}
