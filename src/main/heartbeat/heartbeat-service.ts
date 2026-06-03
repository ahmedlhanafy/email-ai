import type { Reminder, Nudge } from '@shared/domain/reminders'
import type { Repositories, CreateReminderInput } from '../storage/repositories'
import type { AIService } from '../ai/types'
import type { EventBus } from '../core/event-bus'
import type { Scheduler } from '../core/scheduler'
import type { ConfigStore } from '../core/config'
import type { Logger } from '../core/logger'
import type { Notifier } from './notifier'

const HEARTBEAT_MS = 60_000

/**
 * Heartbeat + reminders. A scheduler tick scans for things needing attention (due reminders,
 * stale awaiting-reply, unanswered important/action-needed mail) and raises deduped nudges +
 * OS notifications. The heartbeat workflow expands the detector set; this baseline covers reminders
 * and a simple action-needed detector.
 */
export class HeartbeatService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private bus: EventBus,
    private scheduler: Scheduler,
    private config: ConfigStore,
    private notifier: Notifier,
    private log: Logger
  ) {}

  start(): void {
    this.scheduler.every('heartbeat', HEARTBEAT_MS, () => this.runDetectorsOnce())
  }

  stop(): void {
    this.scheduler.cancel('heartbeat')
  }

  private inQuietHours(): boolean {
    const { start, end, enabled } = this.config.get().quietHours
    if (!enabled) return false
    const now = new Date()
    // Minutes-since-midnight so the user can pick e.g. 22:30, not just whole hours.
    const m = now.getHours() * 60 + now.getMinutes()
    return start > end ? m >= start || m < end : m >= start && m < end
  }

  runDetectorsOnce(): void {
    let raised = 0
    // 1) due reminders. listDue() excludes already-fired one-shots; markFired() takes each out of
    //    the due set so it never re-fires on subsequent ticks.
    for (const r of this.repos.reminders.listDue(Date.now())) {
      if (this.raiseNudge('reminder_due', r.title, r.note ?? 'Reminder due', `reminder:${r.id}`, r.messageId, r.threadId)) {
        raised++
      }
      this.repos.reminders.markFired(r.id)
    }
    // 2) unanswered action-needed mail (older than 1 day, still unread)
    const dayAgo = Date.now() - 24 * 3600_000
    for (const t of this.repos.threads.list({ limit: 300 })) {
      if (t.unreadCount === 0) continue
      const hasAction = t.labels.some((l) => l.name === 'Action needed' && l.source !== 'manual')
      if (hasAction && t.lastDate < dayAgo) {
        if (
          this.raiseNudge(
            'action_needed',
            `Still needs action: ${t.subject}`,
            t.snippet,
            `action:${t.id}`,
            null,
            t.id
          )
        ) {
          raised++
        }
      }
    }
    if (raised > 0) this.log.info(`heartbeat raised ${raised} nudge(s)`)
  }

  private raiseNudge(
    kind: Parameters<Repositories['nudges']['upsert']>[0]['kind'],
    title: string,
    detail: string,
    dedupeKey: string,
    messageId: Nudge['messageId'],
    threadId: Nudge['threadId']
  ): boolean {
    const n = this.repos.nudges.upsert({ kind, title, detail, dedupeKey, messageId, threadId })
    if (!n) return false
    this.bus.emit('nudge:new', n)
    // Always create the in-app nudge above; only the OS notification respects the notifications
    // toggle + quiet hours. The notification is raised even when no window is open (that's exactly
    // when it matters) and routes its click through to focus/recreate the window + navigate.
    const cfg = this.config.get()
    if (cfg.notificationsEnabled && !this.inQuietHours()) {
      this.notifier.show(title, detail, { threadId })
    }
    return true
  }

  // ---- reminder CRUD (exposed for IPC handlers) ----
  createReminder(input: CreateReminderInput): Reminder {
    const r = this.repos.reminders.create(input)
    this.bus.emit('reminders:changed', {})
    return r
  }
  listReminders(): Reminder[] {
    return this.repos.reminders.list()
  }
  completeReminder(id: string): void {
    this.repos.reminders.setStatus(id, 'done')
    this.bus.emit('reminders:changed', {})
  }
  snoozeReminder(id: string, untilMs: number): void {
    this.repos.reminders.snooze(id, untilMs)
    this.bus.emit('reminders:changed', {})
  }
  listNudges(): Nudge[] {
    return this.repos.nudges.listActive()
  }
  dismissNudge(id: string): void {
    this.repos.nudges.dismiss(id)
  }
}
