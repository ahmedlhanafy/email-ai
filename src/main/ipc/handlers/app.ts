import { app } from 'electron'
import type { AppContainer } from '../../core/service-container'
import { checkForUpdatesManual } from '../../platform/updater'

export function registerAppHandlers(c: AppContainer): void {
  c.registry.handle('app:ping', ({ ts }) => ({
    pong: true as const,
    ts,
    version: app.getVersion()
  }))

  // Manual "Check for updates" (Settings). No-op (ok:false) in dev/unpackaged builds; results are
  // surfaced asynchronously via 'ui:toast' + the updater's own events.
  c.registry.handle('app:checkForUpdates', () =>
    checkForUpdatesManual(c.bus, c.logger.child('updater'))
  )
}
