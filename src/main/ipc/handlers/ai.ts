import type { AppContainer } from '../../core/service-container'

export function registerAiHandlers(c: AppContainer): void {
  c.registry.handle('ai:status', async () => {
    await c.ai.refreshChatAvailability()
    return c.ai.capabilities()
  })
}
