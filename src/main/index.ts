import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { join } from 'path'
import { resolvePaths } from './core/paths'
import { loadDotEnv } from './core/load-env'
import { ConfigStore, effectiveLabelSince } from './core/config'
import { createLogger } from './core/logger'
import { IpcRegistry } from './ipc/registry'
import { EventBus } from './core/event-bus'
import { Scheduler } from './core/scheduler'
import type { AppContainer, CoreContainer } from './core/service-container'
import { registerAll } from './ipc/register-all'
import { initStorage, type StorageHandle } from './storage'
import { runSelfTests } from './selftest'
import { SecretStore } from './core/secret-store'
import { ProviderRegistry } from './providers/provider-registry'
import { SyncManager } from './sync/sync-manager'
import { OutboxEngine } from './sync/outbox-engine'
import { OnDeviceAI } from './ai/ai-service'
import { SearchService } from './search/search-service'
import { EmbeddingIndexer } from './search/embedding-indexer'
import { Labeler } from './labeling/labeler'
import { QueryService } from './nlquery/query-service'
import { SmartReplyService } from './replies/smart-reply-service'
import { ReplyNeedService } from './replies/reply-need-service'
import { ComposeAssistService } from './replies/compose-assist-service'
import { CatchMeUpService } from './catchup/catchup-service'
import { BriefService } from './brief/brief-service'
import { DecomposeService } from './decompose/decompose-service'
import { AgentService } from './agent/agent-service'
import { ToolRegistry } from './agent/tools/registry'
import { AgentRegistry } from './agent/agent-registry'
import { READ_TOOLS } from './agent/tools/read-tools'
import { MUTATE_TOOLS } from './agent/tools/mutate-tools'
import { PRESENT_TOOL } from './agent/tools/present-tool'
import { DELEGATE_TOOL, setDelegationRegistry } from './agent/tools/delegate-tool'
import { GENERAL } from './agent/definitions/general'
import { EXAMPLE } from './agent/definitions/example'
import { HeartbeatService } from './heartbeat/heartbeat-service'
import { NewMailNotifier } from './heartbeat/new-mail-notifier'
import { Notifier } from './heartbeat/notifier'
import { SnoozeEngine } from './heartbeat/snooze-engine'
import { DevStatusService } from './dev/dev-status-service'
import { LlmTelemetryService } from './dev/llm-telemetry-service'
import type { ThreadId } from '@shared/domain/ids'
import type { IpcRequestMap, ComposeHandoff } from '@shared/ipc/contract'
import { installApplicationMenu, menuActionsFromBus } from './platform/menu'
import { TrayController } from './platform/tray'
import {
  setAppUserModelId,
  startCrashReporter,
  wirePowerMonitor,
  wireGracefulQuit,
  wireErrorCapture,
  wireRendererRecovery
} from './platform/lifecycle'
import { registerMailtoProtocol, extractMailtoFromArgv } from './platform/deeplinks'
import type { ParsedMailto } from './platform/mailto'
import { initAutoUpdater } from './platform/updater'

/**
 * Construct the post-init services on top of the boot deps + opened storage, producing the
 * fully-populated AppContainer that handlers are registered against.
 */
function buildAppContainer(core: CoreContainer, storage: StorageHandle): AppContainer {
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
  const catchUp = new CatchMeUpService(repos, ai, core.logger.child('catchup'))
  const brief = new BriefService(repos, ai, core.logger.child('brief'))
  const decompose = new DecomposeService(repos, ai, core.logger.child('decompose'))
  // Agent framework: a tool registry (read + mutate tools) and an agent registry (the general
  // definition), wired into the thin AgentService facade that drives runs via AgentRuntime.
  const toolRegistry = new ToolRegistry()
  for (const t of [...READ_TOOLS, ...MUTATE_TOOLS, PRESENT_TOOL, DELEGATE_TOOL]) toolRegistry.register(t)
  const agentRegistry = new AgentRegistry()
  agentRegistry.register(GENERAL)
  agentRegistry.register(EXAMPLE)
  // The runtime's delegate dispatch resolves sub-agent definitions through this registry; inject it once
  // at boot (the AgentService-built RunContext carries only the tool registry).
  setDelegationRegistry(agentRegistry)
  const agent = new AgentService(
    toolRegistry,
    agentRegistry,
    { repos, ai, search, smartReply, brief },
    core.logger.child('agent')
  )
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
    catchUp,
    brief,
    decompose,
    agent,
    heartbeat,
    snooze,
    devStatus,
    llmTelemetry
  }
}

let mainWindow: BrowserWindow | null = null
/**
 * A thread the renderer should navigate to as soon as it has loaded. Set by the notification click
 * router when the window had to be (re)created — we can't emit 'app:openThread' until the renderer
 * is up, so we stash the target and flush it on did-finish-load.
 */
let pendingOpenThread: ThreadId | null = null
/**
 * A compose payload (menu/tray trigger or parsed mailto:) the renderer should open once it has
 * loaded. Set when the window had to be (re)created before we could emit 'compose:new'. Flushed on
 * did-finish-load. Only the most recent pending compose is kept.
 */
let pendingCompose: ParsedMailto | null = null
let trayController: TrayController | null = null
/** Live detached compose windows (one per 'compose:openWindow'), tracked so they're GC'd on close. */
const composeWindows: BrowserWindow[] = []
/**
 * The first payload a detached compose window must receive, buffered by webContents.id until that
 * window's renderer signals 'compose:ready'. Flushing on the renderer-driven ready signal (not raw
 * 'did-finish-load') closes the race where the DOM finishes loading before React mounts and registers
 * its 'compose:new'/'compose:hydrate' listeners — which would otherwise drop a popped-out draft.
 */
const pendingComposePayload = new Map<
  number,
  | { channel: 'compose:hydrate'; state: ComposeHandoff }
  | { channel: 'compose:new'; prefill: IpcRequestMap['compose:openWindow']['req'] }
>()

function buildCoreContainer(): CoreContainer {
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

function createWindow(container: CoreContainer): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 920,
    show: false,
    title: 'Lumen',
    backgroundColor: '#ffffff',
    // Frameless with native macOS traffic lights inset over the content.
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 17 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.on('ready-to-show', () => win.show())
  win.webContents.on('did-finish-load', () => {
    container.bus.emit('app:ready', { version: app.getVersion() })
    // Flush a deferred notification-click navigation now that the renderer is live.
    if (pendingOpenThread !== null) {
      container.bus.emit('app:openThread', { threadId: pendingOpenThread })
      pendingOpenThread = null
    }
    // Flush a deferred compose (menu/tray/mailto) raised before the renderer was up.
    // Target this (main) window only, not a bus broadcast, to avoid clobbering detached composers.
    if (pendingCompose !== null) {
      win.webContents.send('compose:new', pendingCompose)
      pendingCompose = null
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

/**
 * Open a fresh compose in a SEPARATE top-level window. Same preload / sandbox / contextIsolation as
 * the main window, but smaller and loaded at the renderer's `#compose` route. Once the renderer is up
 * we deliver to THIS window only (not a broadcast) EITHER a 'compose:hydrate' (full in-progress state,
 * for a pop-out — `opts.hydrate`) OR a 'compose:new' prefill (a fresh compose — `opts.prefill`, the
 * 'compose:openWindow' path). The window is tracked so it can be GC'd on close.
 */
function createComposeWindow(
  container: CoreContainer,
  opts: { prefill?: IpcRequestMap['compose:openWindow']['req']; hydrate?: ComposeHandoff } = {}
): BrowserWindow {
  const win = new BrowserWindow({
    width: 720,
    height: 680,
    minWidth: 520,
    show: false,
    title: 'New Message',
    backgroundColor: '#ffffff',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 17 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.on('ready-to-show', () => win.show())
  // Buffer the first payload for THIS window and flush it only when its renderer signals
  // 'compose:ready' (handled once, globally, below). We must NOT send on raw 'did-finish-load': the
  // DOM can finish loading before React mounts and registers the 'compose:new'/'compose:hydrate'
  // listeners, which would silently drop a popped-out draft (hydrate has no fallback). Mirrors the
  // main window's renderer-driven 'pendingCompose' deferral.
  pendingComposePayload.set(
    win.webContents.id,
    opts.hydrate
      ? { channel: 'compose:hydrate', state: opts.hydrate }
      : { channel: 'compose:new', prefill: opts.prefill ?? {} }
  )
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.on('closed', () => {
    pendingComposePayload.delete(win.webContents.id)
    const i = composeWindows.indexOf(win)
    if (i !== -1) composeWindows.splice(i, 1)
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#compose`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'compose' })
  }
  composeWindows.push(win)
  return win
}

/** Return the live main window, recreating it if it was closed (e.g. on macOS with no windows). */
function ensureWindow(container: AppContainer): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow
  mainWindow = createWindow(container)
  return mainWindow
}

/**
 * Route an OS-notification click: focus/restore/show the window (recreating it if it was closed),
 * then navigate the renderer to the target thread. If the window had to be recreated the renderer
 * isn't loaded yet, so the navigation is deferred to did-finish-load via pendingOpenThread.
 */
function handleNotificationClick(container: AppContainer, threadId: ThreadId | null): void {
  const existing = mainWindow && !mainWindow.isDestroyed()
  const win = ensureWindow(container)
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (threadId === null) return
  if (existing) {
    // Window already up: emit immediately.
    container.bus.emit('app:openThread', { threadId })
  } else {
    // Freshly (re)created: wait for the renderer to load before navigating.
    pendingOpenThread = threadId
  }
}

/**
 * Open a fresh compose surface: focus/restore/show the window (recreating it if it was closed), then
 * emit 'compose:new' with the (optional) prefill. Sources: the menu's New Message, the tray Compose
 * item, and a clicked mailto: deep link. If the window had to be recreated the renderer isn't loaded
 * yet, so the emit is deferred to did-finish-load via pendingCompose.
 */
function handleComposeNew(container: AppContainer, prefill: ParsedMailto): void {
  const existing = mainWindow && !mainWindow.isDestroyed()
  const win = ensureWindow(container)
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (existing) {
    // Target the main window only. Using bus.emit here would fan out via getAllWindows(),
    // clobbering in-progress drafts in any detached compose windows and (with composeInNewWindow
    // on) spawning a duplicate detached window. The dedicated #compose window gets its own prefill
    // via did-finish-load, not through this path.
    win.webContents.send('compose:new', prefill)
  } else {
    pendingCompose = prefill
  }
}

// Windows taskbar grouping / notification attribution + local crash dumps. Must run before any
// window or notification is created.
setAppUserModelId()
startCrashReporter()

/** Set once the AppContainer exists (inside whenReady); lets early app-event handlers route compose. */
let appContainer: AppContainer | null = null

// Self-test runs headless with ephemeral DBs and must not contend for the single-instance lock
// (so it can run while a dev instance is open).
const isSelfTest = process.argv.includes('--selftest')
const gotLock = isSelfTest ? true : app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
    // Windows/Linux warm-start deep link: a mailto: may ride in the second-launch argv.
    const parsed = extractMailtoFromArgv(argv)
    if (parsed && appContainer) handleComposeNew(appContainer, parsed)
  })

  app.whenReady().then(async () => {
    const core = buildCoreContainer()
    core.logger.info('app ready', `v${app.getVersion()} · provider=${core.config.get().providerMode}`)
    const storage = initStorage(core)

    const selftestIdx = process.argv.indexOf('--selftest')
    if (selftestIdx !== -1) {
      const only = process.argv.slice(selftestIdx + 1).filter((a) => !a.startsWith('-'))
      const ok = await runSelfTests(core, only)
      app.exit(ok ? 0 : 1)
      return
    }

    const container = buildAppContainer(core, storage)
    appContainer = container
    // Notification click-through routes here: focus/recreate the window + navigate to the thread.
    core.notifier.setClickHandler(({ threadId }) => handleNotificationClick(container, threadId))
    // OS toast on NEW incoming mail. Not in buildAppContainer: it needs the index-scoped window getter
    // (() => mainWindow, which is reassigned on recreate). start() is deferred until post-backfill below.
    const newMail = new NewMailNotifier(
      container.repos,
      container.sync,
      core.config,
      core.notifier,
      () => mainWindow,
      core.logger.child('newmail')
    )
    registerAll(container)
    // Dev-only: begin tapping the bus immediately so the status menu reflects startup sync/backfill.
    container.devStatus?.start()
    // Detached compose window: registered here (not in registerAll) since it needs the window factory.
    container.registry.handle('compose:openWindow', (prefill) => {
      const win = createComposeWindow(container, { prefill })
      win.focus()
      return { ok: true as const }
    })
    // Pop an inline (main-window) compose OUT into a fresh detached window, hydrated with its full state.
    container.registry.handle('compose:popOut', (req) => {
      const win = createComposeWindow(container, { hydrate: req.state })
      win.focus()
      return { ok: true as const }
    })
    // Pop a detached compose's draft back IN to the main window inline (targeted hydrate, not a broadcast).
    container.registry.handle('compose:popIn', (req) => {
      const win = ensureWindow(container)
      if (win.isMinimized()) win.restore()
      win.focus()
      win.webContents.send('compose:hydrate', { state: req.state })
      return { ok: true as const }
    })
    // A detached compose window's renderer has mounted and registered its listeners: flush the payload
    // buffered for THAT window (looked up by sender webContents). Registered raw (not via the typed
    // registry) since it's the one handler that needs the sender's identity. Wrapped in IpcResult to
    // match the renderer's invoke() contract.
    ipcMain.handle('compose:ready', (e) => {
      const buffered = pendingComposePayload.get(e.sender.id)
      if (buffered) {
        pendingComposePayload.delete(e.sender.id)
        if (buffered.channel === 'compose:hydrate') {
          e.sender.send('compose:hydrate', { state: buffered.state })
        } else {
          e.sender.send('compose:new', buffered.prefill)
        }
      }
      return { ok: true, value: { ok: true as const } }
    })
    mainWindow = createWindow(container)

    // ---- platform integration: menu, tray + unread badge, lifecycle, deep links ----
    installApplicationMenu(menuActionsFromBus(core.bus))

    trayController = new TrayController(
      container.repos,
      {
        open: () => {
          const win = ensureWindow(container)
          if (win.isMinimized()) win.restore()
          win.show()
          win.focus()
        },
        compose: () => handleComposeNew(container, {})
      },
      core.logger.child('tray')
    )
    trayController.init()
    trayController.refreshBadge()
    // Recompute the dock/taskbar unread badge whenever mail changes, and on a slow timer as a backstop.
    container.bus.on('sync:changeset', () => trayController?.refreshBadge())
    container.scheduler.every('unread-badge', 60_000, () => trayController?.refreshBadge())

    // OS suspend/resume pauses/re-arms scheduler timers; before-quit stops timers + flushes the DB.
    wirePowerMonitor(core.scheduler, core.logger.child('power'))
    wireGracefulQuit(core.scheduler, storage.db, core.logger.child('quit'))
    app.on('before-quit', () => trayController?.dispose())
    // Tear down the AI embedding utility process so it doesn't linger after the window closes.
    app.on('before-quit', () => container.ai.dispose?.())
    // Dev-only: clear the status aggregator's timers + bus subscriptions on quit.
    app.on('before-quit', () => container.devStatus?.dispose())
    app.on('before-quit', () => container.llmTelemetry?.dispose())
    // Process-level crash capture -> log + 'ui:toast' error (never silent).
    wireErrorCapture(core.bus, core.logger.child('crash'))
    // A dead renderer reloads/recreates instead of leaving a blank window.
    wireRendererRecovery(
      () => mainWindow,
      () => {
        mainWindow = createWindow(container)
      },
      core.logger.child('renderer')
    )
    // mailto: deep links (macOS 'open-url' + cold-start argv) open a prefilled compose.
    registerMailtoProtocol((parsed) => handleComposeNew(container, parsed), core.logger.child('deeplink'))

    // Auto-update: packaged-only. Checks the configured feed on launch + on the Settings button.
    // No-op in dev/unpackaged so source/CI runs never contact a feed. Surfaces via 'ui:toast'.
    initAutoUpdater(core.bus, core.logger.child('updater'))

    // initial sync, then embed + label backfill, then live push simulation
    void container.ai.refreshChatAvailability()
    void container.sync
      .syncAll()
      .then(async () => {
        // Detect an embedding-backend/dim switch and rebuild+re-embed the vec index if needed,
        // BEFORE anything embeds so we never mix incompatible vectors in one index. Quick check.
        await container.indexer.reconcileBackend()

        // Start LIVE mail watching + operational timers IMMEDIATELY. These must NOT be gated behind the
        // (potentially very long) AI embed/label catch-up below — otherwise, on a large mailbox, new
        // mail wouldn't auto-sync until the whole backlog is embedded/labeled. Watching first is what
        // lets the inbox refresh itself.
        container.sync.startWatching()
        container.heartbeat.start()
        // newMail is safe to start now (not gated on backfill): it only notifies for recently-dated
        // messages, so a historical backfill — whose mail carries old dates — never floods the user.
        newMail.start()
        container.snooze.start()
        // Retry due outbox rows (backoff/restart recovery) + TTL-sweep stale echo fingerprints.
        container.scheduler.every('outbox-drain', 30_000, () => container.outbox.drain())
        container.scheduler.every('echo-sweep', 5 * 60_000, () => container.sync.echo.sweep())
        // Prune terminal outbox rows so the table can't grow unbounded (sent > 24h, capped failed
        // history). Run hourly + once at startup to reclaim anything left from a prior session.
        container.scheduler.every('outbox-prune', 60 * 60_000, () => {
          const removed = container.repos.outbox.pruneTerminal()
          if (removed > 0) container.logger.debug(`pruned ${removed} terminal outbox row(s)`)
        })
        container.repos.outbox.pruneTerminal()
        // Self-heal sends orphaned by a crash mid-delivery (stuck in 'sending'), before first drain.
        const recovered = container.repos.outbox.requeueStuck()
        if (recovered > 0) container.logger.debug(`requeued ${recovered} stuck outbox row(s)`)
        void container.outbox.drain()
        // Initial sync may have landed new mail before the badge listener was live — recompute now.
        trayController?.refreshBadge()

        // AI catch-up (embeddings + labels for the EXISTING mailbox) runs LAST, in the background, so
        // it can take as long as it needs without blocking live sync / new-mail delivery above.
        await container.indexer.backfillPending()
        await container.labeler.backfillUnlabeled()
      })
      .catch((e) => container.logger.error('startup sync/index failed', e))

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow(container)
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
