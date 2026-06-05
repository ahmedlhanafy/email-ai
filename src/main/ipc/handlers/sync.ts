import type { AppContainer } from '../../core/service-container'

export function registerSyncHandlers(c: AppContainer): void {
  c.registry.handle('sync:trigger', async () => {
    await c.sync.syncAll()
    return { ok: true as const }
  })
}
