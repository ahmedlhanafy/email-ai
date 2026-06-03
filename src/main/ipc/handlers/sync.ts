import type { ServiceContainer } from '../../core/service-container'

export function registerSyncHandlers(c: ServiceContainer): void {
  c.registry.handle('sync:trigger', async () => {
    await c.sync!.syncAll()
    return { ok: true as const }
  })

  c.registry.handle('sync:status', () =>
    c.providers!.accountConfigs().map((a) => c.sync!.statusFor(a.id))
  )
}
