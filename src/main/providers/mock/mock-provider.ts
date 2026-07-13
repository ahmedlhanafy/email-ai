import type { AccountId, ProviderMessageId } from '@shared/domain/ids'
import type { ProviderFamily, ProviderKind, UnsubscribeInfo } from '@shared/domain/model'
import {
  asCursor,
  type BackfillPage,
  type ChangesResult,
  type MailProvider,
  type NormalizedMessage,
  type ProviderAccountProfile,
  type ProviderChange,
  type ProviderCursor,
  type SendInput
} from '../types'
import { buildSeed, syntheticArrival } from './seed'

const PAGE_SIZE = 4

interface ChangeLogEntry {
  seq: number
  change: ProviderChange
}

/** In-memory mailbox with a monotonic change log. cursor = String(seq). */
class MockMailbox {
  private messages = new Map<string, NormalizedMessage>()
  private order: string[] = [] // providerId order, newest-first
  private log: ChangeLogEntry[] = []
  private seq = 0
  private arrivals = 0

  constructor(seed: NormalizedMessage[]) {
    const sorted = [...seed].sort((a, b) => b.date - a.date)
    for (const m of sorted) {
      this.messages.set(m.providerId, m)
      this.order.push(m.providerId)
    }
  }

  head(): ProviderCursor {
    return asCursor(String(this.seq))
  }

  get(providerId: ProviderMessageId): NormalizedMessage | undefined {
    return this.messages.get(providerId)
  }

  page(pageToken: string | null): BackfillPage {
    const start = pageToken ? parseInt(pageToken, 10) : 0
    const slice = this.order.slice(start, start + PAGE_SIZE)
    const messages = slice.map((id) => this.messages.get(id)!).filter(Boolean)
    const nextStart = start + PAGE_SIZE
    const hasMore = nextStart < this.order.length
    return {
      messages,
      nextPageToken: hasMore ? String(nextStart) : null,
      cursor: hasMore ? null : this.head()
    }
  }

  changesSince(cursor: ProviderCursor): ChangesResult {
    const from = parseInt(cursor, 10)
    if (Number.isNaN(from)) {
      return { changes: [], cursor: this.head(), resyncRequired: true }
    }
    const changes = this.log.filter((e) => e.seq > from).map((e) => e.change)
    return { changes, cursor: this.head() }
  }

  private record(change: ProviderChange): void {
    this.seq++
    this.log.push({ seq: this.seq, change })
  }

  addMessage(m: NormalizedMessage): void {
    this.messages.set(m.providerId, m)
    this.order.unshift(m.providerId)
    this.record({ kind: 'upsert', message: m })
  }

  setRead(providerId: ProviderMessageId, isRead: boolean): void {
    const m = this.messages.get(providerId)
    if (!m) return
    m.isRead = isRead
    this.record({ kind: 'upsert', message: { ...m } })
  }

  modifyLabels(providerId: ProviderMessageId, add: string[], remove: string[]): void {
    const m = this.messages.get(providerId)
    if (!m) return
    const set = new Set(m.labels)
    add.forEach((l) => set.add(l))
    remove.forEach((l) => set.delete(l))
    m.labels = [...set]
    this.record({ kind: 'upsert', message: { ...m } })
  }

  setStarred(providerId: ProviderMessageId, isStarred: boolean): void {
    const m = this.messages.get(providerId)
    if (!m) return
    m.isStarred = isStarred
    this.record({ kind: 'upsert', message: { ...m } })
  }

  /** Move a message into a (well-known) folder, mutating its primary placement. */
  move(providerId: ProviderMessageId, folder: string): void {
    const m = this.messages.get(providerId)
    if (!m) return
    m.folder = folder
    this.record({ kind: 'upsert', message: { ...m } })
  }

  /** Permanently drop a message from the mailbox, recording a delete so sync prunes it. */
  remove(providerId: ProviderMessageId): void {
    if (!this.messages.has(providerId)) return
    this.messages.delete(providerId)
    this.order = this.order.filter((id) => id !== providerId)
    this.record({ kind: 'delete', providerId })
  }

  /** Simulate organic activity: a few new mails arrive once, then it goes quiet (demo only). */
  private static MAX_ARRIVALS = 3
  tick(provider: ProviderFamily, me: string): boolean {
    if (this.arrivals >= MockMailbox.MAX_ARRIVALS) return false
    if (Math.random() < 0.5) {
      this.arrivals++
      this.addMessage(syntheticArrival(provider, me, this.arrivals))
      return true
    }
    return false
  }
}

export interface MockProviderOptions {
  kind: ProviderKind
  family: ProviderFamily
  accountId: AccountId
  profile: ProviderAccountProfile
  /** simulate push every N ms (0 = disabled) */
  tickMs?: number
  /**
   * Pre-built mailbox contents. When provided (demo personas), seeds from this instead of the legacy
   * buildSeed() storyline — letting each demo account carry its own rich, persona-specific inbox.
   */
  seed?: NormalizedMessage[]
}

export class MockProvider implements MailProvider {
  readonly kind: ProviderKind
  readonly accountId: AccountId
  private mailbox: MockMailbox
  private profile: ProviderAccountProfile
  private family: ProviderFamily
  private timer: ReturnType<typeof setInterval> | null = null
  private tickMs: number
  /** In-memory provider-side drafts (fake ids). Mocks never round-trip to a backend. */
  private drafts = new Map<string, SendInput>()
  private draftSeq = 0

  constructor(opts: MockProviderOptions) {
    this.kind = opts.kind
    this.accountId = opts.accountId
    this.family = opts.family
    this.profile = opts.profile
    this.tickMs = opts.tickMs ?? 0
    this.mailbox = new MockMailbox(opts.seed ?? buildSeed(opts.family, opts.profile.email))
  }

  signIn(): Promise<ProviderAccountProfile> {
    // No real auth for mocks; "signing in" just resolves the canned profile (no UI, no tokens).
    return Promise.resolve(this.profile)
  }

  connect(): Promise<ProviderAccountProfile> {
    return Promise.resolve(this.profile)
  }

  backfill(pageToken: string | null): Promise<BackfillPage> {
    return Promise.resolve(this.mailbox.page(pageToken))
  }

  changesSince(cursor: ProviderCursor): Promise<ChangesResult> {
    return Promise.resolve(this.mailbox.changesSince(cursor))
  }

  watch(onSignal: () => void): () => void {
    if (this.tickMs > 0) {
      this.timer = setInterval(() => {
        const changed = this.mailbox.tick(this.family, this.profile.email)
        if (changed) onSignal()
      }, this.tickMs)
    }
    return () => {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
    }
  }

  setFlags(providerId: ProviderMessageId, flags: { isRead?: boolean; isStarred?: boolean }): Promise<void> {
    if (flags.isRead !== undefined) this.mailbox.setRead(providerId, flags.isRead)
    if (flags.isStarred !== undefined) this.mailbox.setStarred(providerId, flags.isStarred)
    return Promise.resolve()
  }

  modifyLabels(providerId: ProviderMessageId, add: string[], remove: string[]): Promise<void> {
    this.mailbox.modifyLabels(providerId, add, remove)
    return Promise.resolve()
  }

  move(providerId: ProviderMessageId, folder: string): Promise<void> {
    this.mailbox.move(providerId, folder)
    return Promise.resolve()
  }

  trash(providerId: ProviderMessageId): Promise<void> {
    // Recoverable trash in the mock = move into the 'trash' well-known folder.
    this.mailbox.move(providerId, 'trash')
    return Promise.resolve()
  }

  deletePermanently(providerId: ProviderMessageId): Promise<void> {
    this.mailbox.remove(providerId)
    return Promise.resolve()
  }

  send(_input: SendInput): Promise<void> {
    return Promise.resolve()
  }

  createDraft(input: SendInput): Promise<{ providerDraftId: string }> {
    const providerDraftId = `mock-draft-${++this.draftSeq}`
    this.drafts.set(providerDraftId, input)
    return Promise.resolve({ providerDraftId })
  }

  updateDraft(providerDraftId: string, input: SendInput): Promise<void> {
    this.drafts.set(providerDraftId, input)
    return Promise.resolve()
  }

  deleteDraft(providerDraftId: string): Promise<void> {
    this.drafts.delete(providerDraftId)
    return Promise.resolve()
  }

  sendDraft(providerDraftId: string): Promise<void> {
    // Sending a mock draft just consumes it (no synthetic Sent message is injected).
    this.drafts.delete(providerDraftId)
    return Promise.resolve()
  }

  getAttachment(
    providerId: ProviderMessageId,
    attachmentId: string
  ): Promise<{ filename: string; mimeType: string; data: string }> {
    // Mocks never round-trip to a real backend; return a tiny deterministic fake blob.
    const att = this.findAttachment(providerId, attachmentId)
    return Promise.resolve({
      filename: att?.filename ?? `${attachmentId}.txt`,
      mimeType: att?.mimeType ?? 'text/plain',
      data: Buffer.from(`mock attachment ${attachmentId}`, 'utf8').toString('base64')
    })
  }

  getUnsubscribe(_providerId: ProviderMessageId): Promise<UnsubscribeInfo | undefined> {
    // Mocks carry no internet headers; the body-scan fallback covers any opt-out in mock fixtures.
    return Promise.resolve(undefined)
  }

  private findAttachment(providerId: ProviderMessageId, attachmentId: string) {
    const msg = this.mailbox.get(providerId)
    return msg?.attachments.find((a) => a.id === attachmentId)
  }

  /**
   * Inject a fully-formed message into the mailbox at runtime (used by the demo "Generate new email"
   * control). It lands in the change log so the next syncAccount() incremental pass commits it through
   * the normal path — UI refresh + labeler/brief/reply-need all fire on it as on any real arrival.
   */
  injectMessage(m: NormalizedMessage): NormalizedMessage {
    this.mailbox.addMessage(m)
    return m
  }

  // ---- test helpers (deterministic injection) ----
  _injectArrival(): NormalizedMessage {
    return this.injectMessage(
      syntheticArrival(this.family, this.profile.email, Math.floor(Math.random() * 100000))
    )
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
