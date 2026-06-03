import type { AccountId } from '@shared/domain/ids'
import type { ChangeSet, ChangeSetItem, SyncStatus } from '@shared/domain/events'
import { asCursor, type MailProvider, type ProviderCursor } from '../providers/types'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { Repositories } from '../storage/repositories'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'
import { EchoReconciler, fingerprint, folderFingerprint, sendFingerprint } from './echo-reconciler'
import { toUpsertInput } from './normalize'

export type ChangeSetListener = (cs: ChangeSet) => void

export class SyncManager {
  readonly echo: EchoReconciler
  private unwatchers: Array<() => void> = []
  private syncing = new Set<string>()
  private listeners: ChangeSetListener[] = []

  constructor(
    private repos: Repositories,
    private providers: ProviderRegistry,
    private bus: EventBus,
    private log: Logger
  ) {
    this.echo = new EchoReconciler(repos.pendingWrites)
  }

  /** Downstream consumers (embed/label/catch-up) subscribe to committed ChangeSets. */
  onChangeSet(fn: ChangeSetListener): void {
    this.listeners.push(fn)
  }

  async syncAll(): Promise<void> {
    for (const { cfg, provider } of this.providers.all()) {
      await this.syncAccount(cfg.id, provider).catch((e) => {
        this.log.error(`sync failed for ${cfg.email}`, e)
        this.repos.syncState.save(cfg.id, { phase: 'error' })
        this.bus.emit('sync:progress', { accountId: cfg.id, phase: 'error', done: 0, total: null })
        this.bus.emit('ui:toast', { level: 'error', message: `Couldn't sync ${cfg.email}.` })
      })
    }
  }

  async syncAccount(accountId: AccountId, provider: MailProvider): Promise<void> {
    if (this.syncing.has(accountId)) return
    this.syncing.add(accountId)
    try {
      const state = this.repos.syncState.get(accountId)
      if (!state?.cursor) {
        await provider.connect()
        await this.backfill(accountId, provider)
      } else {
        await this.incremental(accountId, provider, asCursor(state.cursor))
      }
      this.emitStatus(accountId)
    } finally {
      this.syncing.delete(accountId)
    }
  }

  /** Start push watchers for all accounts; a signal triggers an incremental sync. */
  startWatching(): void {
    for (const { cfg, provider } of this.providers.all()) {
      const unwatch = provider.watch(() => {
        void this.syncAccount(cfg.id, provider).catch((e) => this.log.error('watch sync failed', e))
      })
      this.unwatchers.push(unwatch)
    }
  }

  private async backfill(accountId: AccountId, provider: MailProvider): Promise<void> {
    this.repos.syncState.save(accountId, { phase: 'backfill' })
    this.bus.emit('sync:progress', { accountId, phase: 'backfill', done: 0, total: null })

    let pageToken: string | null = null
    let done = 0
    let finalCursor: ProviderCursor | null = null

    do {
      const page = await provider.backfill(pageToken)
      const { items, version } = this.commitBatch(accountId, page.messages.map((m) => ({ upsert: m })), false)
      done += page.messages.length
      if (items.length) this.publish({ accountId, mailboxVersion: version, items })
      this.bus.emit('sync:progress', { accountId, phase: 'backfill', done, total: null })
      pageToken = page.nextPageToken
      if (page.cursor) finalCursor = page.cursor
    } while (pageToken)

    this.repos.syncState.save(accountId, {
      cursor: finalCursor ?? asCursor(''),
      phase: 'incremental',
      pageToken: null
    })
    this.log.info(`backfill complete for ${accountId}: ${done} messages`)
  }

  private async incremental(
    accountId: AccountId,
    provider: MailProvider,
    cursor: ProviderCursor
  ): Promise<void> {
    const res = await provider.changesSince(cursor)
    if (res.resyncRequired) {
      this.log.warn(`cursor invalid for ${accountId}; full resync`)
      this.repos.syncState.save(accountId, { cursor: null, phase: 'needs_full_resync' })
      await this.backfill(accountId, provider)
      return
    }
    if (res.changes.length === 0) {
      // still advance cursor so we don't re-scan the same window
      this.repos.syncState.save(accountId, { cursor: res.cursor, phase: 'incremental' })
      return
    }

    const ops = res.changes.map((ch) =>
      ch.kind === 'delete' && ch.providerId
        ? ({ delete: ch.providerId } as const)
        : ({ upsert: ch.message! } as const)
    )
    const { items, version } = this.commitBatch(accountId, ops, true, res.cursor)
    if (items.length) this.publish({ accountId, mailboxVersion: version, items })
    this.log.info(`incremental ${accountId}: ${items.length} changes`)
  }

  /**
   * Apply a batch + (optionally) advance the cursor in ONE transaction — the atomicity that keeps
   * a crash from losing mail.
   */
  private commitBatch(
    accountId: AccountId,
    ops: Array<{ upsert: import('../providers/types').NormalizedMessage } | { delete: import('@shared/domain/ids').ProviderMessageId }>,
    advanceCursor: boolean,
    cursor?: ProviderCursor
  ): { items: ChangeSetItem[]; version: number } {
    return this.repos.tx(() => {
      const items: ChangeSetItem[] = []
      for (const op of ops) {
        if ('upsert' in op) {
          const m = op.upsert
          // Echo suppression: a send we just performed re-appears as an inbound delivery (a copy
          // landing in OUR inbox, e.g. when we mail ourselves). Drop that duplicate, but NEVER drop
          // the Sent copy itself (folder='sent') — that's the wanted result of the send.
          if (m.folder.trim().toLowerCase() !== 'sent') {
            const sendFp = sendFingerprint(accountId, m.to, m.subject, m.bodyText)
            if (this.echo.shouldSuppress(sendFp)) continue
          }
          // Flag echo: our own setFlags write bounces back as a full-message upsert. Consume the
          // matching fingerprint so the change isn't re-broadcast (which would flicker the UI). The
          // message is still persisted to keep storage authoritative.
          const readEcho = this.echo.shouldSuppress(
            fingerprint(accountId, m.providerId, 'isRead', String(m.isRead))
          )
          const starEcho = this.echo.shouldSuppress(
            fingerprint(accountId, m.providerId, 'isStarred', String(m.isStarred))
          )
          // Folder echo: our own archive/trash/spam/move write-back bounces back as a full-message
          // upsert whose normalized `folder` now reflects the move. Consume the matching fingerprint
          // so the move isn't re-broadcast (storage is still updated to stay authoritative).
          const folderEcho = this.echo.shouldSuppress(
            folderFingerprint(accountId, m.providerId, m.folder)
          )
          const r = this.repos.messages.upsert(toUpsertInput(accountId, op.upsert))
          if ((readEcho || starEcho || folderEcho) && !r.isNew) continue
          items.push({ messageId: r.id, threadId: r.threadId, isNew: r.isNew, deleted: false })
        } else {
          const id = this.repos.messages.findIdByProvider(accountId, op.delete)
          if (id) {
            const msg = this.repos.messages.get(id)
            this.repos.messages.delete(id)
            if (msg) items.push({ messageId: id, threadId: msg.threadId, isNew: false, deleted: true })
          }
        }
      }
      const version = this.repos.syncState.save(accountId, {
        cursor: advanceCursor ? (cursor ?? null) : undefined,
        phase: 'incremental',
        bumpVersion: items.length > 0
      })
      return { items, version }
    })
  }

  private publish(cs: ChangeSet): void {
    this.bus.emit('sync:changeset', cs)
    for (const l of this.listeners) {
      try {
        l(cs)
      } catch (e) {
        this.log.error('changeset listener threw', e)
      }
    }
  }

  private emitStatus(accountId: AccountId): void {
    this.bus.emit('sync:status', this.statusFor(accountId))
  }

  statusFor(accountId: AccountId): SyncStatus {
    const st = this.repos.syncState.get(accountId)
    return {
      accountId,
      phase: (st?.phase as SyncStatus['phase']) ?? 'idle',
      lastSyncedAt: st?.lastSyncedAt ?? null,
      messageCount: this.repos.db
        .prepare(`SELECT COUNT(*) c FROM messages WHERE account_id = ?`)
        .pluck()
        .get(accountId) as number
    }
  }

  dispose(): void {
    for (const u of this.unwatchers) u()
    this.unwatchers = []
  }
}
