import { app } from 'electron'
import type { ServiceContainer } from '../../core/service-container'

export function registerAppHandlers(c: ServiceContainer): void {
  c.registry.handle('app:ping', ({ ts }) => ({
    pong: true as const,
    ts,
    version: app.getVersion()
  }))
}
