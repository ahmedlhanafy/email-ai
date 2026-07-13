import type { AppContainer } from '../core/service-container'
import { registerAppHandlers } from './handlers/app'
import { registerMailHandlers } from './handlers/mail'
import { registerTriageHandlers } from './handlers/triage'
import { registerComposeHandlers } from './handlers/compose'
import { registerAccountsHandlers } from './handlers/accounts'
import { registerDemoHandlers } from './handlers/demo'
import { registerAiHandlers } from './handlers/ai'
import { registerAgentHandlers } from './handlers/agent'
import { registerSessionHandlers } from './handlers/sessions'
import { registerSearchHandlers } from './handlers/search'
import { registerFeatureHandlers } from './handlers/features'
import { registerSettingsHandlers } from './handlers/settings'
import { registerMenuHandlers } from './handlers/menu'
import { registerDevHandlers } from './handlers/dev'
import { registerUiHandlers } from './handlers/ui'

/**
 * The single place IPC handlers are wired. Each module contributes a registerXxxHandlers(container)
 * call here as it comes online.
 */
export function registerAll(c: AppContainer): void {
  registerAppHandlers(c)
  registerMailHandlers(c)
  registerTriageHandlers(c)
  registerComposeHandlers(c)
  registerAccountsHandlers(c)
  registerDemoHandlers(c)
  registerAiHandlers(c)
  registerAgentHandlers(c)
  registerSessionHandlers(c)
  registerSearchHandlers(c)
  registerFeatureHandlers(c)
  registerSettingsHandlers(c)
  registerMenuHandlers(c)
  registerDevHandlers(c)
  registerUiHandlers(c)
}
