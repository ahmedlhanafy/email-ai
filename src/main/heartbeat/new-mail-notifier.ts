import type { BrowserWindow } from 'electron'
import type { ChangeSet } from '@shared/domain/events'
import type { Account, EmailAddress, Message } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { SyncManager } from '../sync/sync-manager'
import type { ConfigStore, AppConfig } from '../core/config'
import type { Logger } from '../core/logger'
import type { Notifier } from './notifier'

/**
 * Raises a native OS notification when NEW incoming mail lands. Subscribes to committed sync
 * ChangeSets and, per batch, pops a single toast (or a summary when several arrive at once).
 *
 * Independent of the dock/taskbar badge (which TrayController owns): we only surface the toast, and
 * only when the window isn't already focused — a user staring at the inbox doesn't need a toast on
 * top. OS toggle (notificationsEnabled) + quiet hours are honored, mirroring HeartbeatService.
 */
/**
 * Only notify for mail that genuinely just arrived. A backfill (initial sync, or a re-walk of a large
 * mailbox) re-ingests historical messages as isNew — but they carry OLD dates, so this window keeps
 * them from flooding the user with toasts. Genuinely new mail has a current date and passes.
 */
const RECENT_WINDOW_MS = 10 * 60_000

export class NewMailNotifier {
  private started = false

  constructor(
    private repos: Repositories,
    private sync: SyncManager,
    private config: ConfigStore,
    private notifier: Notifier,
    private getWindow: () => BrowserWindow | null,
    private log: Logger
  ) {}

  /**
   * Subscribe to committed ChangeSets. Idempotent. MUST be called only AFTER the first-run backfill
   * has completed: backfill marks EVERY message isNew, so starting earlier would flood the user with
   * a toast per historical message. index.ts calls this next to heartbeat.start(), post-backfill.
   */
  start(): void {
    if (this.started) return
    this.started = true
    this.sync.onChangeSet((cs) => this.onChangeSet(cs))
  }

  private onChangeSet(cs: ChangeSet): void {
    try {
      const cfg = this.config.get()
      if (!cfg.notificationsEnabled) return
      if (this.inQuietHours(cfg)) return

      // User is actively looking at the app — the badge still updates; don't pop OS toasts on top.
      const win = this.getWindow()
      if (win && !win.isDestroyed() && win.isFocused() && win.isVisible()) return

      // Resolve the inbox label-id set once per batch. We recompute per changeset (rather than
      // memoizing for the notifier's lifetime) so accounts added after the first changeset — whose
      // freshly-created inbox label wouldn't otherwise be in a long-lived cache — are still matched.
      const inboxLabelIds = this.inboxLabelIds()

      const candidates: Message[] = []
      for (const item of cs.items) {
        if (!item.isNew || item.deleted) continue
        try {
          const m = this.repos.messages.get(item.messageId)
          if (!m) continue
          if (m.isRead) continue
          // Skip backfilled history: only mail dated within the recency window is a real "new arrival".
          if (Date.now() - m.date > RECENT_WINDOW_MS) continue
          if (!this.inInbox(m, inboxLabelIds)) continue
          const acct = this.repos.accounts.get(m.accountId)
          if (acct && this.fromSelf(m.from.email, acct)) continue
          candidates.push(m)
        } catch (e) {
          // A thrown getter on one item must not abort the batch.
          this.log.warn('failed to inspect changeset item', e)
        }
      }

      if (candidates.length === 0) return

      if (candidates.length === 1) {
        const m = candidates[0]
        this.notifier.show(senderLabel(m.from), m.subject?.trim() || '(no subject)', {
          threadId: m.threadId
        })
        return
      }

      // Several at once → one summary toast. Clicking just focuses the window (no single thread).
      const n = candidates.length
      const distinct: string[] = []
      for (const m of candidates) {
        const label = senderLabel(m.from)
        if (!distinct.includes(label)) distinct.push(label)
      }
      this.notifier.show(`${n} new messages`, summarizeSenders(distinct), { threadId: null })
    } catch (e) {
      // Never let a notification failure throw out of the changeset listener.
      this.log.warn('new-mail notification failed', e)
    }
  }

  /** Mirror of HeartbeatService.inQuietHours: minutes-since-midnight, inclusive start / exclusive end. */
  private inQuietHours(cfg: AppConfig): boolean {
    const { start, end, enabled } = cfg.quietHours
    if (!enabled) return false
    const now = new Date()
    const m = now.getHours() * 60 + now.getMinutes()
    return start > end ? m >= start || m < end : m >= start && m < end
  }

  /**
   * A message is "in inbox" if its primary folder is inbox OR it carries a label whose canonical
   * identity is well-known 'inbox'. Inbox membership is authoritative via labels, not just folder —
   * but MessageLabel only carries the labelId, so we resolve the well-known field off the labels
   * table. The caller passes the resolved id set (computed once per batch) to avoid re-querying.
   */
  private inInbox(m: Message, inboxLabelIds: Set<string>): boolean {
    if (m.folder.toLowerCase() === 'inbox') return true
    return m.labels.some((l) => inboxLabelIds.has(l.labelId))
  }

  /**
   * Label ids whose well-known identity is 'inbox'. Recomputed per changeset (labels is a tiny
   * table) rather than memoized, so accounts added after the first changeset are reflected.
   */
  private inboxLabelIds(): Set<string> {
    const ids = new Set<string>()
    for (const l of this.repos.labels.listAll()) {
      if (l.wellKnown === 'inbox') ids.add(l.id)
    }
    return ids
  }

  /** "From self": the sender matches the account's primary address or any of its aliases. */
  private fromSelf(email: string, acct: Account): boolean {
    const e = email.toLowerCase()
    if (acct.email.toLowerCase() === e) return true
    return acct.aliases.some((a) => a.toLowerCase() === e)
  }
}

/** Display name for a sender, falling back to the bare address. */
function senderLabel(from: EmailAddress): string {
  return from.name?.trim() || from.email
}

/** "Alice, Bob and 3 others" — first 2 distinct sender labels, with an overflow tail. */
function summarizeSenders(labels: string[]): string {
  const head = labels.slice(0, 2)
  const rest = labels.length - head.length
  if (rest <= 0) return head.join(', ')
  return `${head.join(', ')} and ${rest} other${rest === 1 ? '' : 's'}`
}
