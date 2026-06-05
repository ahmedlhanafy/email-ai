import type { ThreadId } from '@shared/domain/ids'
import type { ChangeSet, ChangeSetItem } from '@shared/domain/events'
import type { Repositories } from '../storage/repositories'
import type { EventBus } from '../core/event-bus'
import type { Scheduler } from '../core/scheduler'
import type { ConfigStore } from '../core/config'
import type { Logger } from '../core/logger'
import type { Notifier } from './notifier'

/** How often the sweep looks for snoozes that have expired. */
const SWEEP_MS = 45_000

/**
 * Thread snooze: hides a thread from the inbox (and every non-snoozed listing) until a future time,
 * then auto-returns it. A scheduler sweep unsnoozes due threads, moves them back to the inbox, emits
 * a synthetic changeset so the renderer refetches its folder lists, and raises a "back in inbox"
 * nudge + OS notification. The IPC handlers (mail:snoozeThread / mail:unsnooze) reuse the same
 * changeset emit so the inbox updates immediately.
 */
export class SnoozeEngine {
  constructor(
    private repos: Repositories,
    private bus: EventBus,
    private scheduler: Scheduler,
    private config: ConfigStore,
    private notifier: Notifier,
    private log: Logger
  ) {}

  start(): void {
    this.scheduler.every('snooze-sweep', SWEEP_MS, () => this.sweepOnce())
  }

  stop(): void {
    this.scheduler.cancel('snooze-sweep')
  }

  private inQuietHours(): boolean {
    const { start, end, enabled } = this.config.get().quietHours
    if (!enabled) return false
    const now = new Date()
    // Minutes-since-midnight, mirroring HeartbeatService.
    const m = now.getHours() * 60 + now.getMinutes()
    return start > end ? m >= start || m < end : m >= start && m < end
  }

  /** Snooze a thread until `untilMs`; it drops from non-snoozed listings. Emits a changeset. */
  snooze(threadId: ThreadId, untilMs: number): void {
    this.repos.threads.snooze(threadId, untilMs)
    this.emitThreadChangeset(threadId)
  }

  /** Clear a thread's snooze now (manual un-snooze from the Snoozed view). Emits a changeset. */
  unsnooze(threadId: ThreadId): void {
    this.repos.threads.unsnooze(threadId)
    this.emitThreadChangeset(threadId)
  }

  /**
   * Sweep snoozes whose window has passed: unsnooze, move back to inbox, emit a changeset, and raise
   * a deduped "back in inbox" nudge + OS notification. Runs in one transaction per thread for the
   * local mutations; the changeset/nudge are best-effort side effects.
   */
  sweepOnce(now: number = Date.now()): void {
    const due = this.repos.threads.listDueSnoozed(now)
    for (const threadId of due) {
      // Isolate each thread: a poison thread must not starve the successors behind it.
      try {
        const thread = this.repos.threads.get(threadId)
        this.repos.tx(() => {
          this.repos.threads.unsnooze(threadId)
          // Return the thread to the inbox so it re-surfaces where the user expects it.
          this.repos.threads.setThreadFolder(threadId, 'inbox')
        })
        this.emitThreadChangeset(threadId)
        const subject = thread?.subject ?? 'A snoozed conversation'
        const n = this.repos.nudges.upsert({
          kind: 'snooze_returned',
          title: 'Back in your inbox',
          detail: subject,
          // Scope dedupe to this snooze return; once dismissed it can re-raise on a future return.
          dedupeKey: `snooze_return:${threadId}`,
          threadId
        })
        if (n) {
          this.bus.emit('nudge:new', n)
          if (this.config.get().notificationsEnabled && !this.inQuietHours()) {
            this.notifier.show('Back in your inbox', subject, { threadId })
          }
        }
      } catch (err) {
        this.log.error(`snooze sweep failed for thread ${threadId}`, err)
      }
    }
    if (due.length > 0) this.log.info(`snooze sweep returned ${due.length} thread(s)`)
  }

  /**
   * Emit a synthetic 'sync:changeset' for a single thread so the renderer (which refetches its
   * folder-scoped lists on every changeset) drops/re-adds the thread without a dedicated channel.
   * Items carry the thread's message ids so an open reading pane reconciles too.
   */
  private emitThreadChangeset(threadId: ThreadId): void {
    const thread = this.repos.threads.get(threadId)
    if (!thread) return
    const items: ChangeSetItem[] = this.repos.messages
      .listByThread(threadId)
      .map((m) => ({ messageId: m.id, threadId, isNew: false, deleted: false }))
    const cs: ChangeSet = {
      accountId: thread.accountId,
      mailboxVersion: this.repos.syncState.get(thread.accountId)?.mailboxVersion ?? 0,
      items
    }
    this.bus.emit('sync:changeset', cs)
  }
}
