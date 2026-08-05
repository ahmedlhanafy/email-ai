import type { AccountId } from '@shared/domain/ids'
import type { ChangeSet, ChangeSetItem, SyncStatus } from '@shared/domain/events'
import { asCursor, type MailProvider, type ProviderCursor } from '../providers/types'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { Repositories } from '../storage/repositories'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'
import { classifyError, ProviderError } from '../providers/retry'
import { EchoReconciler, fingerprint, folderFingerprint, sendFingerprint } from './echo-reconciler'
import { toUpsertInput } from './normalize'
import { yieldToEventLoop } from '../core/event-loop'

export type ChangeSetListener = (cs: ChangeSet) => void

/**
 * Per-account circuit breaker. A mailbox that keeps failing (throttling, an outage, or an expired
 * sign-in) must not hammer the API every 30s forever, so we hold it off with growing backoff. A
 * single successful sync clears it. `auth` marks an account whose token is dead (needs re-sign-in);
 * we still back off but the toast tells the user to re-authenticate.
 */
interface AccountBackoff {
  /** epoch ms before which we skip this account entirely */
  until: number
  /** consecutive failure count, drives the backoff curve and "repeated failure" toast */
  failures: number
  kind: 'transient' | 'auth'
}

const BACKOFF_BASE_MS = 60_000
const BACKOFF_CAP_MS = 30 * 60_000
/** Surface a user-facing toast only after this many consecutive failures (avoid one-blip noise). */
const TOAST_AFTER_FAILURES = 2

export class SyncManager {
  readonly echo: EchoReconciler
  private unwatchers: Array<() => void> = []
  private syncing = new Set<string>()
  private listeners: ChangeSetListener[] = []
  /** Per-account circuit breakers (see AccountBackoff). Absent = healthy. */
  private backoff = new Map<string, AccountBackoff>()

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
      // One account throwing must never abort the loop or strand the others; syncAccount swallows +
      // classifies its own errors, so this catch is only a last-resort guard.
      await this.syncAccount(cfg.id, provider).catch((e) =>
        this.log.error(`unexpected sync error for ${cfg.email}`, e)
      )
      // Mock/cached providers can resolve without a meaningful I/O turn. Keep one account's initial
      // walk from flowing straight into the next account on a microtask-only chain.
      await yieldToEventLoop()
    }
  }

  async syncAccount(accountId: AccountId, provider: MailProvider): Promise<void> {
    if (this.syncing.has(accountId)) return
    // Respect a per-account circuit breaker so a failing mailbox isn't retried every tick.
    const bo = this.backoff.get(accountId)
    if (bo && Date.now() < bo.until) {
      this.log.debug(`skipping ${accountId}: backed off for ${bo.until - Date.now()}ms`)
      return
    }
    this.syncing.add(accountId)
    try {
      const state = this.repos.syncState.get(accountId)
      // Route to backfill for a fresh account (no cursor) OR a backfill still in progress (phase
      // 'backfill') — the latter now carries an anchor cursor but isn't finished, so we must RESUME it
      // (backfill reads the saved pageToken) rather than prematurely switching to incremental and
      // leaving the older pages unfetched. Once backfill flips phase to 'incremental', we stay there.
      if (!state?.cursor || state.phase === 'backfill') {
        await provider.connect()
        await this.backfill(accountId, provider)
      } else {
        await this.incremental(accountId, provider, asCursor(state.cursor))
      }
      this.onAccountRecovered(accountId)
      this.emitStatus(accountId)
    } catch (e) {
      this.onAccountFailed(accountId, e)
    } finally {
      this.syncing.delete(accountId)
    }
  }

  /**
   * Release an account after a successful interactive re-authentication. An auth failure leaves both
   * an in-memory circuit breaker and a persisted terminal `auth_error`; calling syncAccount() alone
   * would respect that stale breaker and return without ever replacing the status shown by the
   * renderer. Clear both immediately, then let the caller kick an incremental sync in the background.
   */
  accountReauthenticated(accountId: AccountId): void {
    this.backoff.delete(accountId)
    const st = this.repos.syncState.get(accountId)
    if (st?.phase === 'auth_error') {
      this.repos.syncState.save(accountId, { phase: st.cursor ? 'incremental' : 'idle' })
    }
    this.emitStatus(accountId)
    this.log.info(`account ${accountId} reauthenticated; auth backoff cleared`)
  }

  /**
   * Classify a sync failure and arm a per-account backoff instead of poisoning the engine. Transient
   * (throttle/5xx/network) → grow backoff, resume later. Auth (dead token) → back off AND toast the
   * user to re-sign-in. Fatal → back off once and surface. We never leave the account hammering the
   * API on the 30s tick; the breaker clears on the next successful sync.
   */
  private onAccountFailed(accountId: AccountId, raw: unknown): void {
    const err = raw instanceof ProviderError ? raw : classifyError(raw)
    const prev = this.backoff.get(accountId)
    const failures = (prev?.failures ?? 0) + 1
    const kind: AccountBackoff['kind'] = err.isAuth ? 'auth' : 'transient'

    // Honor a server Retry-After when present; otherwise grow exponential backoff with jitter.
    const expo = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (failures - 1))
    const delay = err.retryAfterMs ?? Math.floor(expo / 2 + Math.random() * (expo / 2))
    this.backoff.set(accountId, { until: Date.now() + delay, failures, kind })

    this.log.warn(
      `sync failed for ${accountId} (${kind}, status ${err.status ?? 'n/a'}, failure #${failures}); backing off ${delay}ms`,
      err.message
    )
    // Persist a TERMINAL 'auth_error' for dead tokens so the renderer can show a persistent reconnect
    // prompt; transient failures keep the retryable 'error' phase.
    const phase = kind === 'auth' ? 'auth_error' : 'error'
    this.repos.syncState.save(accountId, { phase })
    this.bus.emit('sync:progress', { accountId, phase, done: 0, total: null })
    this.emitStatus(accountId)

    // Toast once we're past a transient blip (or immediately for an auth failure, which won't fix itself).
    if (kind === 'auth') {
      this.bus.emit('ui:toast', {
        level: 'error',
        message: `${this.emailFor(accountId)} needs you to sign in again.`
      })
    } else if (failures >= TOAST_AFTER_FAILURES) {
      this.bus.emit('ui:toast', {
        level: 'error',
        message: `Couldn't sync ${this.emailFor(accountId)} — retrying with backoff.`
      })
    }
  }

  /** Clear any armed backoff + lingering 'error' phase after a clean sync (recovery). */
  private onAccountRecovered(accountId: AccountId): void {
    if (!this.backoff.has(accountId)) return
    this.backoff.delete(accountId)
    const st = this.repos.syncState.get(accountId)
    if (st?.phase === 'error' || st?.phase === 'auth_error') {
      this.repos.syncState.save(accountId, { phase: st.cursor ? 'incremental' : 'idle' })
    }
    this.log.info(`account ${accountId} recovered; backoff cleared`)
  }

  private emailFor(accountId: AccountId): string {
    return this.providers.accountConfigs().find((a) => a.id === accountId)?.email ?? String(accountId)
  }

  /** Start push watchers for all accounts; a signal triggers an incremental sync. */
  startWatching(): void {
    for (const { cfg, provider } of this.providers.all()) {
      this.watchAccount(cfg.id, provider)
    }
  }

  /**
   * Attach a live push watcher (poll + IMAP IDLE) for a SINGLE account, wiring its signal to an
   * incremental sync. Used by startWatching() at boot AND by the runtime account-add path: an account
   * signed in after boot isn't covered by the startup startWatching() (it didn't exist yet), so
   * without this it would backfill once and then never be polled for new mail until the next restart.
   */
  watchAccount(accountId: AccountId, provider: MailProvider): void {
    const unwatch = provider.watch(() => {
      void this.syncAccount(accountId, provider).catch((e) => this.log.error('watch sync failed', e))
    })
    this.unwatchers.push(unwatch)
  }

  /**
   * Paginated backfill. When `isResync` is true (cursor was invalidated → we dropped it and re-fetch
   * everything), we mark-and-sweep: collect the provider ids actually seen + the folders covered, then
   * after the walk completes DELETE local messages of this account in those folders that the server
   * no longer returned — server-side deletes that happened while our cursor was dead would otherwise
   * linger as orphans (see tombstoneSweep).
   */
  private async backfill(
    accountId: AccountId,
    provider: MailProvider,
    isResync = false
  ): Promise<void> {
    // Resume a normal backfill from its last checkpoint: a mailbox too big to walk in one shot (rate
    // limits, or an app restart) must make forward progress each cycle instead of restarting from page
    // 1 forever — the bug that left huge mailboxes perpetually backfilling and never persisting a
    // cursor (so incremental sync never engaged and new mail stopped flowing). A full resync always
    // restarts from scratch because its tombstone sweep needs the COMPLETE set of surviving ids.
    const resumed = isResync ? null : this.repos.syncState.get(accountId)
    let pageToken: string | null = resumed?.pageToken ?? null
    let finalCursor: ProviderCursor | null = resumed?.cursor ? asCursor(resumed.cursor) : null
    let cursorSaved = Boolean(resumed?.cursor)

    this.repos.syncState.save(accountId, { phase: 'backfill' })
    this.bus.emit('sync:progress', { accountId, phase: 'backfill', done: 0, total: null })

    let done = 0
    // Mark phase of mark-and-sweep: every provider id the server still has, captured during the resync.
    const seen = new Set<string>()

    do {
      const page = await provider.backfill(pageToken)
      // Provider promises may resolve from local/mock data. Yield before the synchronous SQLite
      // transaction so input and pending IPC are serviced between mailbox pages.
      await yieldToEventLoop()
      if (isResync) {
        for (const m of page.messages) seen.add(m.providerId as string)
      }
      const { items, version } = this.commitBatch(accountId, page.messages.map((m) => ({ upsert: m })), false)
      done += page.messages.length
      if (items.length) this.publish({ accountId, mailboxVersion: version, items })
      pageToken = page.nextPageToken
      // Persist the delta anchor (captured at backfill START) the moment we first have it, so
      // incremental can take over and pull new mail even before this big backfill finishes.
      if (page.cursor && !cursorSaved) {
        finalCursor = page.cursor
        cursorSaved = true
      }
      // Checkpoint forward progress so the next cycle RESUMES here instead of re-walking from page 1.
      // Skipped for a resync, whose tombstone sweep requires an all-or-nothing single-pass walk.
      if (!isResync) {
        this.repos.syncState.save(accountId, {
          cursor: cursorSaved ? finalCursor : undefined,
          phase: 'backfill',
          pageToken
        })
      }
      this.bus.emit('sync:progress', { accountId, phase: 'backfill', done, total: null })
    } while (pageToken)

    this.repos.syncState.save(accountId, {
      cursor: finalCursor ?? asCursor(''),
      phase: 'incremental',
      pageToken: null
    })
    this.log.info(`backfill complete for ${accountId}: ${done} messages`)

    if (isResync) this.tombstoneSweep(accountId, seen)
  }

  /**
   * Mark-and-sweep tombstone pass after a full (whole-mailbox) resync. Delete local messages of
   * `accountId` whose provider id was NOT in `seen` — the server dropped them while our cursor was
   * invalid. Because a full resync walks EVERY folder, the sweep spans the whole account (scoping to
   * surviving folders would miss a folder the server emptied out entirely).
   *
   * Safety guard: if the resync returned ZERO messages (`seen` empty), we skip — an empty walk is
   * almost always a provider error mid-resync, and sweeping then would nuke a healthy mailbox. A
   * legitimately empty mailbox simply has nothing local to prune anyway. Runs in ONE transaction with
   * the changeset emit so the UI drops the orphans atomically.
   */
  private tombstoneSweep(accountId: AccountId, seen: ReadonlySet<string>): void {
    if (seen.size === 0) return
    const candidates = this.repos.messages.listForTombstoneSweep(accountId)
    const orphans = candidates.filter((c) => !seen.has(c.providerId as string))
    if (orphans.length === 0) return

    const { items, version } = this.repos.tx(() => {
      const out: ChangeSetItem[] = []
      for (const o of orphans) {
        this.repos.messages.delete(o.id)
        out.push({ messageId: o.id, threadId: o.threadId, isNew: false, deleted: true })
      }
      const v = this.repos.syncState.save(accountId, { bumpVersion: out.length > 0 })
      return { items: out, version: v }
    })
    this.log.info(`tombstone sweep for ${accountId}: removed ${items.length} server-deleted message(s)`)
    if (items.length) this.publish({ accountId, mailboxVersion: version, items })
  }

  private async incremental(
    accountId: AccountId,
    provider: MailProvider,
    cursor: ProviderCursor
  ): Promise<void> {
    const res = await provider.changesSince(cursor)
    if (res.resyncRequired) {
      this.log.warn(`cursor invalid for ${accountId}; full resync + tombstone sweep`)
      this.repos.syncState.save(accountId, { cursor: null, phase: 'needs_full_resync' })
      await this.backfill(accountId, provider, /* isResync */ true)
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
    // Mark live so the labeler prioritizes these freshly-arrived messages ahead of any backfill backlog.
    if (items.length) this.publish({ accountId, mailboxVersion: version, items, live: true })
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
