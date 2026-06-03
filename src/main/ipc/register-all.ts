import type { ServiceContainer } from '../core/service-container'
import { registerAppHandlers } from './handlers/app'
import { registerMailHandlers } from './handlers/mail'
import { registerSyncHandlers } from './handlers/sync'
import { registerAiHandlers } from './handlers/ai'
import { registerSearchHandlers } from './handlers/search'
import { registerFeatureHandlers } from './handlers/features'

/**
 * The single place IPC handlers are wired. Each module contributes a registerXxxHandlers(container)
 * call here as it comes online.
 */
export function registerAll(c: ServiceContainer): void {
  registerAppHandlers(c)
  registerMailHandlers(c)
  registerSyncHandlers(c)
  registerAiHandlers(c)
  registerSearchHandlers(c)
  registerFeatureHandlers(c)
}
