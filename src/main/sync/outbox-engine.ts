import type { AccountId } from '@shared/domain/ids'
import type { Repositories, OutboxItem } from '../storage/repositories'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { Logger } from '../core/logger'
import type { EventBus } from '../core/event-bus'
import type { SyncManager } from './sync-manager'
import { sendFingerprint } from './echo-reconciler'

/** Max delivery attempts before an outbox row is parked as terminally 'failed'. */
const MAX_ATTEMPTS = 5
/** Exponential backoff base (ms): attempt n waits ~ BASE * 2^(n-1), capped. */
const BACKOFF_BASE_MS = 15_000
const BACKOFF_CAP_MS = 10 * 60_000

/**
 * Drains the durable outbox: claim a due queued row -> mark sending -> provider.send() (or
 * sendDraft when the draft is already provider-synced) -> on success markSent, record the send's
 * echo fingerprint, delete the originating draft, and kick a light sync so the Sent copy appears;
 * on failure markFailed with exponential backoff until MAX_ATTEMPTS, then park as 'failed'.
 *
 * Single-writer DB makes claimNext's select+flip atomic, so concurrent drains can't double-send.
 */
export class OutboxEngine {
  private draining = false

  constructor(
    private repos: Repositories,
    private providers: ProviderRegistry,
    private sync: SyncManager,
    private bus: EventBus,
    private log: Logger
  ) {}

  /** Drain every due row. Re-entrancy-guarded so overlapping triggers collapse into one pass. */
  async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      const touched = new Set<AccountId>()
      for (;;) {
        const item = this.repos.outbox.claimNext()
        if (!item) break
        const ok = await this.deliver(item)
        if (ok) touched.add(item.accountId)
      }
      // One light sync per account that successfully sent, so the provider's Sent copy is ingested.
      for (const accountId of touched) this.triggerLightSync(accountId)
    } finally {
      this.draining = false
    }
  }

  private async deliver(item: OutboxItem): Promise<boolean> {
    const cfg = this.providers.accountConfigs().find((a) => a.id === item.accountId)
    if (!cfg) {
      this.repos.outbox.markFailed(item.id, `no provider for account ${item.accountId}`)
      return false
    }
    const provider = this.providers.get(cfg)
    try {
      const draft = item.draftId ? this.repos.drafts.get(item.draftId) : null
      if (draft?.providerDraftId) {
        // Draft already lives on the provider — send it in place to keep one canonical copy.
        await provider.sendDraft(draft.providerDraftId)
      } else {
        await provider.send(item.payload)
      }
      this.repos.outbox.markSent(item.id)
      // Suppress the inbound echo of a self-addressed send (the Sent copy is allowed through).
      this.sync.echo.recordLocalWrite(
        sendFingerprint(item.accountId, item.payload.to, item.payload.subject, item.payload.bodyText)
      )
      if (item.draftId) this.repos.drafts.delete(item.draftId)
      this.bus.emit('mail:sent', { accountId: item.accountId, draftId: item.draftId })
      return true
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (item.attempts >= MAX_ATTEMPTS) {
        this.log.error(`outbox ${item.id} permanently failed after ${item.attempts} attempts`, msg)
        this.repos.outbox.markFailed(item.id, msg)
        this.bus.emit('ui:toast', {
          level: 'error',
          message: `Couldn't send your message: ${msg}`
        })
      } else {
        const delay = Math.min(BACKOFF_BASE_MS * 2 ** (item.attempts - 1), BACKOFF_CAP_MS)
        this.log.warn(`outbox ${item.id} send failed (attempt ${item.attempts}); retry in ${delay}ms`, msg)
        this.repos.outbox.markFailed(item.id, msg, Date.now() + delay)
      }
      return false
    }
  }

  private triggerLightSync(accountId: AccountId): void {
    const cfg = this.providers.accountConfigs().find((a) => a.id === accountId)
    if (!cfg) return
    const provider = this.providers.get(cfg)
    void this.sync
      .syncAccount(accountId, provider)
      .catch((e) => this.log.warn('post-send sync failed', e))
  }
}
