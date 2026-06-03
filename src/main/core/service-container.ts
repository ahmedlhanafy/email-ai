import type { ConfigStore } from './config'
import type { Logger } from './logger'
import type { AppPaths } from './paths'
import type { EventBus } from './event-bus'
import type { IpcRegistry } from '../ipc/registry'
import type { Scheduler } from './scheduler'
import type { DB } from '../storage/db'
import type { Repositories } from '../storage/repositories'
import type { SecretStore } from './secret-store'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { SyncManager } from '../sync/sync-manager'
import type { AIService } from '../ai/types'
import type { SearchService } from '../search/search-service'
import type { EmbeddingIndexer } from '../search/embedding-indexer'
import type { Labeler } from '../labeling/labeler'
import type { QueryService } from '../nlquery/query-service'
import type { CatchMeUpService } from '../catchup/catchup-service'
import type { HeartbeatService } from '../heartbeat/heartbeat-service'

/**
 * Dependency container constructed once at boot and injected into every module's register().
 * Phase 0 fills the core seams; later phases extend this interface (db/repos/ai/providers/sync/
 * search) by editing the marked section below as each module is implemented.
 */
export interface ServiceContainer {
  paths: AppPaths
  config: ConfigStore
  logger: Logger
  registry: IpcRegistry
  bus: EventBus
  scheduler: Scheduler

  // ---- extended by later phases ----
  db?: DB
  repos?: Repositories
  secrets?: SecretStore
  providers?: ProviderRegistry
  sync?: SyncManager
  ai?: AIService
  search?: SearchService
  indexer?: EmbeddingIndexer
  labeler?: Labeler
  nlQuery?: QueryService
  catchUp?: CatchMeUpService
  heartbeat?: HeartbeatService
}
