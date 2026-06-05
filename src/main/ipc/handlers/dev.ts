import type { AppContainer } from '../../core/service-container'

export function registerDevHandlers(c: AppContainer): void {
  // Dev-only background-process status snapshot. Returns an empty/idle snapshot in prod (devStatus
  // is undefined when the app is packaged), so the channel stays valid without leaking work.
  c.registry.handle('dev:getStatus', () => c.devStatus?.snapshot() ?? { processes: [], overall: 'idle' })
}
