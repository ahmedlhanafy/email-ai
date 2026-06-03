import { Notification } from 'electron'
import type { ThreadId } from '@shared/domain/ids'
import type { Logger } from '../core/logger'

/** What a clicked notification should open. threadId is null for non-thread-scoped nudges. */
export type NotificationTarget = { threadId: ThreadId | null }

/** Invoked when the user clicks an OS notification. Focuses/recreates the window + navigates. */
export type NotificationClickHandler = (target: NotificationTarget) => void

/**
 * Thin wrapper over electron's Notification that wires click-through. Unlike the old inline usage,
 * notifications are raised even when no window is open (that's exactly when they matter) and clicking
 * one routes through the registered click handler (which focuses/recreates the window + navigates the
 * renderer to the target thread). Quiet-hours suppression is the caller's responsibility — the in-app
 * nudge is always created regardless.
 */
export class Notifier {
  private onClick: NotificationClickHandler = () => {}

  constructor(private log: Logger) {}

  /** Register the single click router (set once at startup from index.ts, which owns the window). */
  setClickHandler(handler: NotificationClickHandler): void {
    this.onClick = handler
  }

  /** Raise an OS notification. No-op (returns false) if the platform can't show one. */
  show(title: string, body: string, target: NotificationTarget): boolean {
    if (!Notification.isSupported()) return false
    try {
      const n = new Notification({ title, body })
      n.on('click', () => {
        try {
          this.onClick(target)
        } catch (e) {
          this.log.warn('notification click handler threw', e)
        }
      })
      n.show()
      return true
    } catch (e) {
      this.log.warn('OS notification failed', e)
      return false
    }
  }
}
