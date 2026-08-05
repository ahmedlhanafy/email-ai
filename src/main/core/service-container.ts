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
import type { OutboxEngine } from '../sync/outbox-engine'
import type { AIService } from '../ai/types'
import type { SearchService } from '../search/search-service'
import type { EmbeddingIndexer } from '../search/embedding-indexer'
import type { Labeler } from '../labeling/labeler'
import type { QueryService } from '../nlquery/query-service'
import type { SmartReplyService } from '../replies/smart-reply-service'
import type { ReplyNeedService } from '../replies/reply-need-service'
import type { ComposeAssistService } from '../replies/compose-assist-service'
import type { BriefService } from '../brief/brief-service'
import type { InboxSnapshotService } from '../brief/inbox-snapshot-service'
import type { CatchMeUpService } from '../catchup/catchup-service'
import type { DecomposeService } from '../decompose/decompose-service'
import type { AgentService } from '../agent/agent-service'
import type { UnsubscribeService } from '../unsubscribe/unsubscribe-service'
import type { HeartbeatService } from '../heartbeat/heartbeat-service'
import type { Notifier } from '../heartbeat/notifier'
import type { SnoozeEngine } from '../heartbeat/snooze-engine'
import type { DevStatusService } from '../dev/dev-status-service'
import type { LlmTelemetryService } from '../dev/llm-telemetry-service'

/**
 * Always-present boot dependencies, constructed before any storage/service init.
 * The headless self-test harness runs against a CoreContainer and builds its own
 * ephemeral services on top of these seams.
 */
export interface CoreContainer {
  paths: AppPaths
  config: ConfigStore
  logger: Logger
  registry: IpcRegistry
  bus: EventBus
  scheduler: Scheduler
  secrets: SecretStore
  /** OS notification surface with click-through routing (window focus/recreate + navigate). */
  notifier: Notifier
}

/**
 * The fully-initialised container injected into every module's register(). Every
 * post-init service is non-optional here, so handlers reference `c.repos` etc.
 * directly without non-null assertions.
 */
export interface AppContainer extends CoreContainer {
  db: DB
  repos: Repositories
  providers: ProviderRegistry
  sync: SyncManager
  outbox: OutboxEngine
  ai: AIService
  search: SearchService
  indexer: EmbeddingIndexer
  labeler: Labeler
  nlQuery: QueryService
  smartReply: SmartReplyService
  /** Gates the inline auto-draft feature: classifies whether a thread's latest message awaits a reply. */
  replyNeed: ReplyNeedService
  composeAssist: ComposeAssistService
  /** Shared, model-free inbox understanding consumed by Brief, catch-up, and Companion. */
  inboxSnapshot: InboxSnapshotService
  brief: BriefService
  catchUp: CatchMeUpService
  decompose: DecomposeService
  agent: AgentService
  /** Executes batch unsubscribes (RFC 8058 one-click / mailto / link) behind the 'unsubscribe:execute' IPC. */
  unsubscribe: UnsubscribeService
  heartbeat: HeartbeatService
  snooze: SnoozeEngine
  /** Dev-only background-process status aggregator (taps the bus, pushes 'dev:status'). Absent in prod. */
  devStatus?: DevStatusService
  /** Dev-only LLM call inspector (collects sanitized AI-backend telemetry, pushes 'dev:llmCall'). Absent in prod. */
  llmTelemetry?: LlmTelemetryService
}
