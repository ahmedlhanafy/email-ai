import type { ServiceContainer } from '../../core/service-container'

export function registerAiHandlers(c: ServiceContainer): void {
  c.registry.handle('ai:status', async () => {
    await c.ai!.refreshChatAvailability()
    return c.ai!.capabilities()
  })
}
