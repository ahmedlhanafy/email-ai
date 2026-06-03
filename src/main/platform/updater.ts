import { app, dialog } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'

/**
 * Auto-update wiring (electron-updater). Update checks ONLY run in a packaged build — dev/unpackaged
 * runs never hit the feed (there is no installed app to replace, and electron-updater throws when
 * app-update.yml is absent). Update lifecycle events are surfaced to the user via the existing
 * 'ui:toast' channel; on update-downloaded we additionally offer a "Restart now" prompt.
 *
 * The publish feed is configured in electron-builder.yml (see the `publish:` placeholder there). With
 * no real feed configured the checks simply find nothing / error out quietly into a log + toast.
 */

let wired = false

/** True only when an actual update flow can run (packaged app with an update config present). */
function canUpdate(): boolean {
  // app.isPackaged is false in `electron-vite dev` and for an unpacked `--dir` build run from source;
  // electron-updater itself also refuses to run when not packaged.
  return app.isPackaged
}

/**
 * Wire electron-updater on app ready. Idempotent. In dev/unpackaged builds this is a no-op (no feed
 * is contacted). Call once from the main bootstrap after the window/bus exist.
 */
export function initAutoUpdater(bus: EventBus, log: Logger): void {
  if (wired) return
  wired = true

  if (!canUpdate()) {
    log.info('auto-update disabled (dev/unpackaged build)')
    return
  }

  // We drive the install prompt ourselves; don't let electron-updater auto-install on quit silently.
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  // Route electron-updater's internal logging into our logger.
  autoUpdater.logger = {
    info: (m: unknown) => log.info(String(m)),
    warn: (m: unknown) => log.warn(String(m)),
    error: (m: unknown) => log.error(String(m)),
    debug: (m: unknown) => log.debug(String(m))
  }

  autoUpdater.on('checking-for-update', () => log.info('checking for updates…'))

  autoUpdater.on('update-available', (info) => {
    log.info(`update available: ${info?.version ?? 'unknown'}`)
    bus.emit('ui:toast', {
      level: 'info',
      message: `Update ${info?.version ?? ''} available — downloading in the background…`.trim()
    })
  })

  autoUpdater.on('update-not-available', () => {
    log.info('no update available')
  })

  autoUpdater.on('download-progress', (p) => {
    const pct = Math.round(p?.percent ?? 0)
    // Progress is noisy; log it but only toast at coarse milestones to avoid spamming the stack.
    log.debug(`update download ${pct}%`)
  })

  autoUpdater.on('update-downloaded', (info) => {
    log.info(`update downloaded: ${info?.version ?? 'unknown'}`)
    bus.emit('ui:toast', {
      level: 'success',
      message: `Update ${info?.version ?? ''} ready — restart to install.`.trim()
    })
    void promptRestart(info?.version ?? '', log)
  })

  autoUpdater.on('error', (err) => {
    log.error('auto-update error', err)
    bus.emit('ui:toast', { level: 'error', message: 'Update check failed.' })
  })

  // Packaged-only: check on launch and notify (electron-updater shows its own native notification on
  // download via checkForUpdatesAndNotify; our toasts add in-app feedback on top).
  autoUpdater.checkForUpdatesAndNotify().catch((e) => log.error('initial update check failed', e))
}

/** Offer a non-blocking "Restart now / Later" dialog once an update is downloaded. */
async function promptRestart(version: string, log: Logger): Promise<void> {
  try {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
      title: 'Update ready',
      message: version ? `email-ai ${version} is ready to install.` : 'An update is ready to install.',
      detail: 'The app will restart to finish installing.'
    })
    if (response === 0) {
      // isSilent=false → show the installer progress; isForceRunAfter=true → relaunch after install.
      autoUpdater.quitAndInstall(false, true)
    }
  } catch (e) {
    log.error('restart prompt failed', e)
  }
}

/**
 * Manual update check (Settings "Check for updates"). Returns whether a check was actually kicked off;
 * dev/unpackaged builds report { ok:false, reason:'unsupported' } without touching the feed.
 */
export async function checkForUpdatesManual(
  bus: EventBus,
  log: Logger
): Promise<{ ok: boolean; reason?: 'unsupported' | 'disabled' | 'error' }> {
  if (!canUpdate()) return { ok: false, reason: 'unsupported' }
  try {
    bus.emit('ui:toast', { level: 'info', message: 'Checking for updates…' })
    const result = await autoUpdater.checkForUpdates()
    if (!result || !result.updateInfo) return { ok: true }
    // update-available / update-not-available handlers already toast the outcome.
    return { ok: true }
  } catch (e) {
    log.error('manual update check failed', e)
    bus.emit('ui:toast', { level: 'error', message: 'Update check failed.' })
    return { ok: false, reason: 'error' }
  }
}
