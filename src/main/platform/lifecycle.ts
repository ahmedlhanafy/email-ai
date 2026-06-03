import { app, crashReporter, powerMonitor } from 'electron'
import type { BrowserWindow, RenderProcessGoneDetails } from 'electron'
import type { EventBus } from '../core/event-bus'
import type { Scheduler } from '../core/scheduler'
import type { DB } from '../storage/db'
import type { Logger } from '../core/logger'

/** Stable AppUserModelID — Windows uses this for taskbar grouping + notification attribution. */
export const APP_USER_MODEL_ID = 'com.emailai.app'

/**
 * Set the Windows AppUserModelID. No-op on other platforms. Must run early (before any window or
 * notification) so taskbar grouping and notification toasts are attributed to this app.
 */
export function setAppUserModelId(): void {
  if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID)
}

/**
 * Start a LOCAL-ONLY crash reporter (no upload server) so native crashes leave a minidump on disk
 * for post-mortem debugging. Best-effort; never throws into boot.
 */
export function startCrashReporter(): void {
  try {
    crashReporter.start({ submitURL: '', uploadToServer: false, compress: true })
  } catch {
    // ignore — crash reporting is best-effort
  }
}

/**
 * Pause every scheduler timer on OS suspend and re-arm on resume, so we don't fire sync/heartbeat
 * ticks against a frozen network while the machine sleeps (and don't get a thundering herd on wake).
 */
export function wirePowerMonitor(scheduler: Scheduler, log: Logger): void {
  powerMonitor.on('suspend', () => {
    log.info('power: suspend → pausing scheduler')
    scheduler.pauseAll()
  })
  powerMonitor.on('resume', () => {
    log.info('power: resume → resuming scheduler')
    scheduler.resumeAll()
  })
}

/**
 * On before-quit: stop all timers and flush the DB to disk (WAL checkpoint) so an in-flight write
 * isn't stranded in the WAL. Idempotent — guards against the double before-quit that can occur when
 * a quit is initiated, vetoed, then re-initiated.
 */
export function wireGracefulQuit(scheduler: Scheduler, db: DB, log: Logger): void {
  let flushed = false
  app.on('before-quit', () => {
    if (flushed) return
    flushed = true
    try {
      scheduler.disposeAll()
    } catch (e) {
      log.warn('scheduler dispose failed', e)
    }
    try {
      // Truncating checkpoint folds the WAL back into the main db file before exit.
      db.pragma('wal_checkpoint(TRUNCATE)')
    } catch (e) {
      log.warn('wal checkpoint failed', e)
    }
  })
}

/**
 * Capture process-level crashes (uncaughtException / unhandledRejection): log them and surface a
 * 'ui:toast' error so the user gets feedback instead of a silent failure. We do NOT rethrow/exit —
 * the goal is to keep the window usable; the toast tells the user something went wrong.
 */
export function wireErrorCapture(bus: EventBus, log: Logger): void {
  process.on('uncaughtException', (err) => {
    log.error('uncaughtException', err)
    safeToast(bus, log, err)
  })
  process.on('unhandledRejection', (reason) => {
    log.error('unhandledRejection', reason)
    safeToast(bus, log, reason)
  })
}

function safeToast(bus: EventBus, log: Logger, err: unknown): void {
  try {
    const message = err instanceof Error ? err.message : String(err)
    bus.emit('ui:toast', { level: 'error', message: `Unexpected error: ${message}` })
  } catch (e) {
    log.warn('failed to emit crash toast', e)
  }
}

/**
 * Recover from a dead renderer (GPU/renderer process gone) instead of leaving a blank window: reload
 * the existing window, or recreate it via `recreate` if it was destroyed/can't reload. A 'killed'
 * reason from an intentional teardown is ignored.
 */
export function wireRendererRecovery(
  getWindow: () => BrowserWindow | null,
  recreate: () => void,
  log: Logger
): void {
  app.on('render-process-gone', (_event, _webContents, details: RenderProcessGoneDetails) => {
    log.error(`render-process-gone: ${details.reason} (exitCode=${details.exitCode})`)
    if (details.reason === 'clean-exit' || details.reason === 'killed') return
    const win = getWindow()
    if (win && !win.isDestroyed()) {
      try {
        win.webContents.reload()
        return
      } catch (e) {
        log.warn('renderer reload failed; recreating window', e)
      }
    }
    recreate()
  })
}
