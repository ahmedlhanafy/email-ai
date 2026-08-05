import { app } from 'electron'
import { resolvePaths } from './paths'
import { loadDotEnv } from './load-env'
import { ConfigStore, effectiveLabelSince } from './config'
import { createLogger } from './logger'
import { IpcRegistry } from '../ipc/registry'
import { EventBus } from './event-bus'
import { Scheduler } from './scheduler'
import type { AppContainer, CoreContainer } from './service-container'
import type { StorageHandle } from '../storage'
import { SecretStore } from './secret-store'
import { ProviderRegistry } from '../providers/provider-registry'
import { SyncManager } from '../sync/sync-manager'
import { OutboxEngine } from '../sync/outbox-engine'
import { OnDeviceAI } from '../ai/ai-service'
import { SearchService } from '../search/search-service'
import { EmbeddingIndexer } from '../search/embedding-indexer'
import { Labeler } from '../labeling/labeler'
import { QueryService } from '../nlquery/query-service'
import { SmartReplyService } from '../replies/smart-reply-service'
import { ReplyNeedService } from '../replies/reply-need-service'
import { ComposeAssistService } from '../replies/compose-assist-service'
import { BriefService } from '../brief/brief-service'
import { InboxSnapshotService } from '../brief/inbox-snapshot-service'
import { CatchMeUpService } from '../catchup/catchup-service'
import { DecomposeService } from '../decompose/decompose-service'
import { AgentService } from '../agent/agent-service'
import { ToolRegistry } from '../agent/tools/registry'
import { AgentRegistry } from '../agent/agent-registry'
import { READ_TOOLS } from '../agent/tools/read-tools'
import { MUTATE_TOOLS } from '../agent/tools/mutate-tools'
import { PRESENT_TOOL } from '../agent/tools/present-tool'
import { DELEGATE_TOOL, setDelegationRegistry } from '../agent/tools/delegate-tool'
import { ASK_USER_TOOL } from '../agent/tools/ask-tool'
import { UNSUBSCRIBE_TOOLS } from '../agent/tools/unsubscribe-tools'
import { GENERAL } from '../agent/definitions/general'
import { EXAMPLE } from '../agent/definitions/example'
import { UNSUBSCRIBER } from '../agent/definitions/unsubscriber'
import { UnsubscribeService } from '../unsubscribe/unsubscribe-service'
import { HeartbeatService } from '../heartbeat/heartbeat-service'
import { Notifier } from '../heartbeat/notifier'
import { SnoozeEngine } from '../heartbeat/snooze-engine'
import { DevStatusService } from '../dev/dev-status-service'
import { LlmTelemetryService } from '../dev/llm-telemetry-service'

export function buildCoreContainer(): CoreContainer {
  loadDotEnv()
  const logger = createLogger('main')
  const paths = resolvePaths()
  const config = new ConfigStore()
  const registry = new IpcRegistry(logger.child('ipc'))
  const bus = new EventBus(registry)
  const scheduler = new Scheduler(logger.child('scheduler'))
  const secrets = new SecretStore(paths, logger.child('secrets'))
  const notifier = new Notifier(logger.child('notifier'))
  return { paths, config, logger, registry, bus, scheduler, secrets, notifier }
}

/**
 * Construct the post-init services on top of the boot deps + opened storage, producing the
 * fully-populated AppContainer that handlers are registered against.
 */
export function buildAppContainer(core: CoreContainer, storage: StorageHandle): AppContainer {
  const { repos } = storage
  const mode = core.config.get().providerMode
  const providers = new ProviderRegistry(
    repos,
    {
      secrets: core.secrets,
      logger: core.logger.child('provider'),
      tickMs: 0
    },
    mode
  )
  providers.ensureAccountRows()
  const sync = new SyncManager(repos, providers, core.bus, core.logger.child('sync'))
  const outbox = new OutboxEngine(repos, providers, sync, core.bus, core.logger.child('outbox'))

  // Dev-only: collect sanitized LLM-call telemetry. Constructed BEFORE the AI service so its `record`
  // sink can be injected; undefined in packaged builds ⇒ the AI service captures nothing in prod.
  const llmTelemetry = !app.isPackaged
    ? new LlmTelemetryService(core.bus, core.logger.child('llmtelemetry'))
    : undefined

  const ai = new OnDeviceAI(
    core.config.get(),
    core.paths,
    core.logger.child('ai'),
    {
      embedBackend: 'auto',
      // Dev-only LLM inspector sink (undefined in prod): backends report sanitized records here.
      telemetry: llmTelemetry?.record,
      // First-run model download (hundreds of MB) progress → 'ai:modelProgress' so the renderer can
      // show a non-blocking banner instead of looking hung. Byte fields are best-effort/optional.
      onModelProgress: (e) =>
        core.bus.emit('ai:modelProgress', {
          phase: e.phase,
          ...(e.phase === 'downloading'
            ? {
                ...(e.loaded !== undefined ? { loaded: e.loaded } : {}),
                ...(e.total !== undefined ? { total: e.total } : {}),
                ...(e.pct !== undefined ? { pct: e.pct } : {})
              }
            : {})
        })
    },
    core.secrets
  )
  const search = new SearchService(repos, ai, core.logger.child('search'))

  // ChangeSet fan-out: new mail is auto-embedded and auto-labeled post-commit.
  const indexer = new EmbeddingIndexer(repos, ai, core.bus, core.logger.child('embed'))
  const labeler = new Labeler(repos, ai, core.bus, core.logger.child('label'), {
    sinceMs: () => effectiveLabelSince(core.config.get().labelSince)
  })
  sync.onChangeSet((cs) => indexer.onChangeSet(cs))
  sync.onChangeSet((cs) => labeler.onChangeSet(cs))

  const nlQuery = new QueryService(repos, ai, search, core.logger.child('ask'))
  const smartReply = new SmartReplyService(repos, ai, core.config, core.logger.child('reply'))
  const replyNeed = new ReplyNeedService(repos, ai, core.logger.child('reply-need'))
  const composeAssist = new ComposeAssistService(ai, core.config, core.logger.child('compose-assist'))
  const inboxSnapshot = new InboxSnapshotService(repos)
  const brief = new BriefService(repos, inboxSnapshot, ai, core.logger.child('brief'))
  const catchUp = new CatchMeUpService(inboxSnapshot)
  const decompose = new DecomposeService(repos, ai, core.logger.child('decompose'))
  // Agent framework: a tool registry (read + mutate tools) and an agent registry (the general
  // definition), wired into the thin AgentService facade that drives runs via AgentRuntime.
  const toolRegistry = new ToolRegistry()
  for (const t of [...READ_TOOLS, ...MUTATE_TOOLS, ...UNSUBSCRIBE_TOOLS, PRESENT_TOOL, DELEGATE_TOOL, ASK_USER_TOOL])
    toolRegistry.register(t)
  const agentRegistry = new AgentRegistry()
  agentRegistry.register(GENERAL)
  agentRegistry.register(EXAMPLE)
  agentRegistry.register(UNSUBSCRIBER)
  // The runtime's delegate dispatch resolves sub-agent definitions through this registry; inject it once
  // at boot (the AgentService-built RunContext carries only the tool registry).
  setDelegationRegistry(agentRegistry)
  const agent = new AgentService(
    toolRegistry,
    agentRegistry,
    { repos, ai, search, smartReply, brief },
    core.logger.child('agent')
  )
  const unsubscribe = new UnsubscribeService({
    repos,
    providers,
    logger: core.logger.child('unsubscribe')
  })
  const heartbeat = new HeartbeatService(
    repos,
    ai,
    core.bus,
    core.scheduler,
    core.config,
    core.notifier,
    core.logger.child('heartbeat')
  )
  const snooze = new SnoozeEngine(
    repos,
    core.bus,
    core.scheduler,
    core.config,
    core.notifier,
    core.logger.child('snooze')
  )

  // Dev-only: aggregate background-process state off the bus and push throttled 'dev:status'.
  // Constructed only in unpackaged/dev builds; absent (undefined) in packaged releases.
  const devStatus = !app.isPackaged
    ? new DevStatusService(core.bus, core.logger.child('devstatus'))
    : undefined

  return {
    ...core,
    db: storage.db,
    repos,
    providers,
    sync,
    outbox,
    ai,
    search,
    indexer,
    labeler,
    nlQuery,
    smartReply,
    replyNeed,
    composeAssist,
    inboxSnapshot,
    brief,
    catchUp,
    decompose,
    agent,
    unsubscribe,
    heartbeat,
    snooze,
    devStatus,
    llmTelemetry
  }
}
