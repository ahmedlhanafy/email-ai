import type { AppConfig } from '../core/config'
import { CLOUD_DEFAULT_MODEL } from '../core/config'
import type { AppPaths } from '../core/paths'
import type { Logger } from '../core/logger'
import type { SecretStore } from '../core/secret-store'
import type { AiModelRole, AiRoleStatus, OllamaModelInfo } from '@shared/domain/ai'
import { AI_MODEL_ROLES } from '@shared/domain/ai'
import {
  NoChatBackendError,
  NoToolSupportError,
  type AICapabilities,
  type AIService,
  type ChatBackend,
  type ChatChunk,
  type ChatMessage,
  type ChatOptions,
  type ChatTool,
  type EmbedBackend,
  type ToolChatMessage,
  type ToolStreamChunk
} from './types'
import { HashEmbedder } from './embedder-hash'
import { WorkerEmbedder } from './embedder-worker'
import { OllamaClient } from './ollama-client'
import { CloudProvider } from './cloud-provider'

/**
 * First-run model-download progress, surfaced to the host so it can broadcast 'ai:modelProgress' to
 * the renderer. 'downloading' carries best-effort byte counts + percent; 'ready' fires once the model
 * is loaded; 'fallback' fires if the transformers embedder fails and the hash embedder takes over.
 */
export type ModelProgressEvent =
  | { phase: 'downloading'; loaded?: number; total?: number; pct?: number }
  | { phase: 'ready' }
  | { phase: 'fallback' }

export interface OnDeviceAIOptions {
  /** 'auto' tries transformers.js then falls back to hash; 'hash' forces the offline embedder. */
  embedBackend?: 'auto' | 'hash'
  /** Sink for first-run model-download progress (host bridges it onto the 'ai:modelProgress' event). */
  onModelProgress?: (e: ModelProgressEvent) => void
  /**
   * Dev-only telemetry sink; forwarded to the chat backends per call so they can report sanitized
   * LLM-call records. Undefined in prod ⇒ no capture, no overhead.
   */
  telemetry?: import('./telemetry').TelemetrySink
}

/** SecretStore keys for cloud BYOK chat keys. Write-only from the renderer; never read back out. */
export const SECRET_KEYS: Record<'anthropic' | 'openai', string> = {
  anthropic: 'ai:anthropic:key',
  openai: 'ai:openai:key'
}

/** Conservative fallback when a chat model isn't in CONTEXT_WINDOWS (e.g. small on-device models). */
const DEFAULT_CONTEXT_WINDOW = 8000

/**
 * Token context windows by chat model, matched on a substring of the configured model name (so
 * dated/versioned tags like 'claude-3-5-sonnet-20240620' or 'gpt-4o-mini' resolve). Used to populate
 * AICapabilities.contextWindow so consumers can size the context they pack into prompts. On-device
 * Ollama models fall through to DEFAULT_CONTEXT_WINDOW (~8k), which suits the small 3B default.
 */
const CONTEXT_WINDOWS: Array<[match: string, window: number]> = [
  // Anthropic — current 200k context across Haiku/Sonnet/Opus.
  ['haiku', 200_000],
  ['sonnet', 200_000],
  ['opus', 200_000],
  // OpenAI — per-model context windows.
  ['gpt-4o', 128_000],
  ['gpt-4-turbo', 128_000],
  ['gpt-4', 8_192],
  ['gpt-3.5-turbo', 16_385]
]

/** Resolve a model name to its context window via substring match; conservative default otherwise. */
function contextWindowFor(model: string | null): number {
  if (!model) return DEFAULT_CONTEXT_WINDOW
  const m = model.toLowerCase()
  for (const [match, window] of CONTEXT_WINDOWS) if (m.includes(match)) return window
  return DEFAULT_CONTEXT_WINDOW
}

/**
 * Default AI implementation. Embeddings: transformers.js (fallback: deterministic hash) — ALWAYS
 * on-device, never cloud (privacy decision). Chat/labeling/ask/smart-reply: the configured 3-role
 * routing (agent/writer/small), each pointing at its own provider+model. When no backend is reachable
 * for a role, callers throw NoChatBackendError and consumers fall back to heuristics.
 */
export class OnDeviceAI implements AIService {
  private hash: HashEmbedder
  /** Off-main-thread transformers.js embedder (utility process); null once it fails -> hash fallback. */
  private transformers: WorkerEmbedder | null
  private ollama: OllamaClient
  /** One cloud backend per provider that has a stored key. Rebuilt on construct + reconfigure. */
  private cloudByProvider = new Map<'anthropic' | 'openai', CloudProvider>()
  private caps: AICapabilities
  /** Latest config, held so resolveRoute() can read aiRouting. */
  private cfg: AppConfig
  private chatChecked = false
  /** Last reachability of the Ollama daemon (it's reachable iff its tags endpoint answered). */
  private ollamaReachable = false
  /** Per-cloud-provider reachability cache from the last probe. */
  private cloudReachable = new Map<'anthropic' | 'openai', boolean>()
  /** Held so capabilities().hasKey + reconfigure() can re-check stored BYOK keys (never reads values out). */
  private secrets: SecretStore | undefined
  /** Sink for first-run model-download progress; emitted on download/ready/fallback. */
  private onModelProgress: OnDeviceAIOptions['onModelProgress']
  /** Dev-only telemetry sink threaded into every routed call via withModel(); undefined in prod. */
  private telemetry: OnDeviceAIOptions['telemetry']

  constructor(
    cfg: AppConfig,
    paths: AppPaths,
    private log: Logger,
    opts?: OnDeviceAIOptions,
    secrets?: SecretStore
  ) {
    this.cfg = cfg
    this.secrets = secrets
    this.onModelProgress = opts?.onModelProgress
    this.telemetry = opts?.telemetry
    this.hash = new HashEmbedder(cfg.embeddingDim)
    this.transformers =
      opts?.embedBackend === 'hash'
        ? null
        : new WorkerEmbedder(cfg.embeddingModel, paths.modelCache, log, (p) =>
            this.onModelProgress?.(p)
          )
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, log)

    // Build a cloud backend for every provider that has a key in the SecretStore. Keys are read here
    // once and held in the backend; they are NEVER surfaced through capabilities() or any IPC response.
    this.buildClouds(cfg, secrets)

    const agentRoute = cfg.aiRouting.agent
    const agentModel = this.routeModel(agentRoute)
    this.caps = {
      embedModel: this.transformers ? cfg.embeddingModel : 'hash-fallback',
      embedDim: cfg.embeddingDim,
      embedBackend: this.transformers ? 'transformers' : 'hash',
      contextWindow: contextWindowFor(agentModel),
      chatAvailable: false,
      supportsStreaming: true,
      hasKey: this.readHasKey(secrets),
      roles: this.computeRoles(cfg)
    }
  }

  private readHasKey(secrets?: SecretStore): AICapabilities['hasKey'] {
    return {
      anthropic: secrets ? secrets.has(SECRET_KEYS.anthropic) : false,
      openai: secrets ? secrets.has(SECRET_KEYS.openai) : false
    }
  }

  /**
   * Rebuild the chat backends IN PLACE from the latest config + secrets (e.g. after a BYOK key,
   * provider, or per-role routing change in Settings) without replacing the AIService instance, so
   * every consumer that holds a reference keeps working. Embeddings are untouched. Re-probes + returns.
   */
  async reconfigure(cfg: AppConfig, secrets: SecretStore): Promise<boolean> {
    this.cfg = cfg
    this.secrets = secrets
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, this.log)
    this.buildClouds(cfg, secrets)
    const agentModel = this.routeModel(cfg.aiRouting.agent)
    this.caps.contextWindow = contextWindowFor(agentModel)
    this.caps.hasKey = this.readHasKey(secrets)
    this.chatChecked = false
    return this.refreshChatAvailability()
  }

  /**
   * (Re)build the cloud backend cache: one CloudProvider per cloud provider that has a key stored.
   * Each backend gets a default model (used when a per-call modelOverride isn't passed): the model on
   * any aiRouting entry pointing at it, else the catalog default.
   */
  private buildClouds(cfg: AppConfig, secrets?: SecretStore): void {
    this.cloudByProvider.clear()
    if (!secrets) return
    for (const provider of ['anthropic', 'openai'] as const) {
      const key = secrets.get(SECRET_KEYS[provider])
      if (!key) continue
      this.cloudByProvider.set(provider, new CloudProvider(provider, key, this.defaultModelFor(cfg, provider), this.log))
    }
  }

  /** A sensible default model for a cloud provider: a configured role's model, else the built-in default. */
  private defaultModelFor(cfg: AppConfig, provider: 'anthropic' | 'openai'): string {
    for (const role of AI_MODEL_ROLES) {
      const route = cfg.aiRouting[role]
      if (route.provider === provider && route.model) return route.model
    }
    return CLOUD_DEFAULT_MODEL[provider]
  }

  /** Resolve a route's model id: explicit model wins; otherwise the provider-appropriate default. */
  private routeModel(route: { provider: 'ollama' | 'anthropic' | 'openai'; model: string | null }): string {
    if (route.provider === 'ollama') return route.model ?? this.ollama.defaultModel()
    return route.model ?? CLOUD_DEFAULT_MODEL[route.provider]
  }

  /**
   * Resolve the backend + model for a call, routed per role (defaulting to 'agent' if unset).
   * Ollama → the ollama client + the route's model (or the on-device default).
   * Cloud → the cached CloudProvider (throws NoChatBackendError if no key) + the route model or default.
   */
  private resolveRoute(role: AiModelRole = 'agent'): {
    backend: ChatBackend
    provider: 'ollama' | 'anthropic' | 'openai'
    model: string
  } {
    const route = this.cfg.aiRouting[role]
    if (route.provider === 'ollama') {
      return { backend: this.ollama, provider: 'ollama', model: route.model ?? this.ollama.defaultModel() }
    }
    const backend = this.cloudByProvider.get(route.provider)
    if (!backend) throw new NoChatBackendError()
    return { backend, provider: route.provider, model: route.model ?? CLOUD_DEFAULT_MODEL[route.provider] }
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return []
    if (this.transformers) {
      try {
        const vectors = await this.transformers.embed(texts)
        this.setEmbedBackend('transformers')
        return vectors
      } catch (e) {
        this.log.warn('transformers embedder failed; falling back to hash embedder', e)
        this.transformers = null
        this.caps.embedModel = 'hash-fallback'
        this.setEmbedBackend('hash')
        // Tell the renderer the download/load gave up so the first-run banner dismisses (search +
        // labeling keep working on the hash embedder; the app was usable throughout).
        this.onModelProgress?.({ phase: 'fallback' })
      }
    }
    return this.hash.embed(texts)
  }

  async chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
    const { backend, model } = await this.resolveAvailable(opts?.role)
    return backend.chat(messages, this.withModel(opts, model))
  }

  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const { backend, model } = await this.resolveAvailable(opts?.role)
    yield* backend.chatStream(messages, this.withModel(opts, model))
  }

  /**
   * Native tool-use streaming for an agent loop. Routes via the role (default 'agent'); the resolved
   * backend MUST be a tool-capable cloud provider — Ollama has no native tool use, so we throw
   * NoToolSupportError and the consumer drops the tool path.
   */
  async *chatWithToolsStream(
    messages: ToolChatMessage[],
    tools: ChatTool[],
    opts?: ChatOptions
  ): AsyncIterable<ToolStreamChunk> {
    const { backend, model } = await this.resolveAvailable(opts?.role ?? 'agent')
    if (!backend.chatWithToolsStream) throw new NoToolSupportError()
    yield* backend.chatWithToolsStream(messages, tools, this.withModel(opts, model))
  }

  /**
   * Resolve a role's route to a backend + verify that backend is reachable (re-probing when not yet
   * checked), throwing NoChatBackendError when it isn't so consumers fall back to heuristics. For
   * Ollama we additionally require the chosen model to be installed.
   */
  private async resolveAvailable(
    role: AiModelRole = 'agent'
  ): Promise<{ backend: ChatBackend; model: string }> {
    if (!this.chatChecked) await this.refreshChatAvailability()
    const { backend, provider, model } = this.resolveRoute(role)
    let reachable: boolean
    if (provider === 'ollama') {
      // Don't latch a transient boot probe miss: re-check the daemon + model on demand.
      reachable = this.ollamaReachable && (await this.ollama.hasModel(model))
      if (!reachable) {
        reachable = await this.ollama.hasModel(model)
        this.ollamaReachable = reachable
      }
    } else {
      reachable = this.cloudReachable.get(provider) === true
      if (!reachable) {
        reachable = await backend.available()
        this.cloudReachable.set(provider, reachable)
      }
    }
    if (!reachable) throw new NoChatBackendError()
    return { backend, model }
  }

  /**
   * Apply the resolved route model as modelOverride + the dev telemetry sink WITHOUT mutating the
   * caller's opts object. The caller's `feature` tag is preserved by the spread; the backend reads it.
   */
  private withModel(opts: ChatOptions | undefined, model: string): ChatOptions {
    return { ...(opts ?? {}), modelOverride: model, telemetry: this.telemetry }
  }

  capabilities(): AICapabilities {
    return this.caps
  }

  /** Expose installed Ollama models for the renderer model picker (refreshed on the last probe). */
  async listOllamaModels(): Promise<OllamaModelInfo[]> {
    return this.ollama.listModels()
  }

  /**
   * Probe every chat backend (Ollama + each keyed cloud provider) and cache per-backend reachability.
   * Refreshes the per-role status map. Returns true if ANY role's backend is reachable right now.
   */
  async refreshChatAvailability(): Promise<boolean> {
    this.chatChecked = true

    this.ollamaReachable = await this.ollama.available()
    this.cloudReachable.clear()
    for (const [provider, backend] of this.cloudByProvider) {
      this.cloudReachable.set(provider, await backend.available())
    }

    this.caps.roles = this.computeRoles(this.cfg)
    this.caps.chatAvailable = Object.values(this.caps.roles).some((r) => r.available)
    return this.caps.chatAvailable
  }

  /** Resolve every role's route to a live status snapshot for the renderer to gate/label per role. */
  private computeRoles(cfg: AppConfig): Record<AiModelRole, AiRoleStatus> {
    const out = {} as Record<AiModelRole, AiRoleStatus>
    for (const role of AI_MODEL_ROLES) {
      const route = cfg.aiRouting[role]
      const cloud = route.provider !== 'ollama' ? this.cloudByProvider.has(route.provider) : false
      const model = this.routeModel(route)
      const available =
        route.provider === 'ollama'
          ? this.ollamaReachable && this.ollama.installedModels().some((m) => m.name === model)
          : cloud && this.cloudReachable.get(route.provider) === true
      out[role] = {
        provider: route.provider,
        model,
        available,
        supportsTools: route.provider !== 'ollama' && cloud
      }
    }
    return out
  }

  private setEmbedBackend(b: EmbedBackend): void {
    this.caps.embedBackend = b
  }

  /**
   * Tear down owned background resources on app quit — specifically the embedding utility process, so
   * it doesn't linger after the main window closes. Safe to call when embeddings fell back to hash
   * (transformers is null). Chat backends are stateless HTTP clients and need no teardown.
   */
  dispose(): void {
    this.transformers?.dispose?.()
  }
}
