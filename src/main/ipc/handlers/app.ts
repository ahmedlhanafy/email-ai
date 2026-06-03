import { app } from 'electron'
import type { AppContainer } from '../../core/service-container'

export function registerAppHandlers(c: AppContainer): void {
  c.registry.handle('app:ping', ({ ts }) => ({
    pong: true as const,
    ts,
    version: app.getVersion()
  }))
}
