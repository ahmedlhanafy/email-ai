import type { AppConfig } from '../core/config'
import { CLOUD_DEFAULT_MODEL } from '../core/config'
import type { AppPaths } from '../core/paths'
import type { Logger } from '../core/logger'
import type { SecretStore } from '../core/secret-store'
import type { AiFeature, AiFeatureStatus } from '@shared/domain/ai'
import { AI_FEATURES } from '@shared/domain/ai'
import {
  NoChatBackendError,
  NoToolSupportError,
  type AICapabilities,
  type AIService,
  type ChatBackend,
  type ChatChunk,
  type ChatMessage,
  type ChatOptions,
  type ChatProvider,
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
/** A resolved route shape: the per-feature AiRoute, or a synthesized one for the legacy global path. */
type AiRouteLike = { provider: ChatProvider; model: string | null }

export type ModelProgressEvent =
  | { phase: 'downloading'; loaded?: number; total?: number; pct?: number }
  | { phase: 'ready' }
  | { phase: 'fallback' }

export interface OnDeviceAIOptions {
  /** 'auto' tries transformers.js then falls back to hash; 'hash' forces the offline embedder. */
  embedBackend?: 'auto' | 'hash'
  /** Sink for first-run model-download progress (host bridges it onto the 'ai:modelProgress' event). */
  onModelProgress?: (e: ModelProgressEvent) => void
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
 * on-device, never cloud (privacy decision). Chat/labeling/ask/smart-reply: the configured
 * chatProvider (ollama | anthropic | openai), with a resilient fallback chain cloud -> Ollama ->
 * heuristic (consumers own the heuristic fallback; we just throw NoChatBackendError when nothing is
 * reachable).
 */
export class OnDeviceAI implements AIService {
  private hash: HashEmbedder
  /** Off-main-thread transformers.js embedder (utility process); null once it fails -> hash fallback. */
  private transformers: WorkerEmbedder | null
  private ollama: OllamaClient
  /** One cloud backend per provider that has a stored key. Rebuilt on construct + reconfigure. */
  private cloudByProvider = new Map<'anthropic' | 'openai', CloudProvider>()
  private caps: AICapabilities
  /** Latest config, held so resolveRoute() can read aiRouting + the legacy chatProvider/ollamaModel. */
  private cfg: AppConfig
  private chatChecked = false
  /** Per-backend reachability cache from the last probe: ollama + one entry per cloud provider. */
  private ollamaReachable = false
  private cloudReachable = new Map<'anthropic' | 'openai', boolean>()
  /** Held so capabilities().hasKey + reconfigure() can re-check stored BYOK keys (never reads values out). */
  private secrets: SecretStore | undefined
  /** Sink for first-run model-download progress; emitted on download/ready/fallback. */
  private onModelProgress: OnDeviceAIOptions['onModelProgress']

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
    this.hash = new HashEmbedder(cfg.embeddingDim)
    this.transformers =
      opts?.embedBackend === 'hash'
        ? null
        : new WorkerEmbedder(cfg.embeddingModel, paths.modelCache, log, (p) =>
            this.onModelProgress?.(p)
          )
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, cfg.ollamaModel, log)

    // Build a cloud backend for every provider that has a key in the SecretStore. Keys are read here
    // once and held in the backend; they are NEVER surfaced through capabilities() or any IPC response.
    this.buildClouds(cfg, secrets)

    this.caps = {
      embedModel: this.transformers ? cfg.embeddingModel : 'hash-fallback',
      embedDim: cfg.embeddingDim,
      embedBackend: this.transformers ? 'transformers' : 'hash',
      chatModel: this.legacyModel(cfg),
      contextWindow: contextWindowFor(this.legacyModel(cfg)),
      chatAvailable: false,
      chatProvider: cfg.chatProvider,
      supportsStreaming: true,
      supportsTools: cfg.chatProvider !== 'ollama' && this.cloudByProvider.has(cfg.chatProvider),
      hasKey: this.readHasKey(secrets),
      features: this.computeFeatures(cfg)
    }
  }

  /** The model the legacy global chatProvider resolves to (cloud route model or ollamaModel). */
  private legacyModel(cfg: AppConfig): string {
    return cfg.chatProvider === 'ollama'
      ? cfg.ollamaModel
      : cfg.chatModel || CLOUD_DEFAULT_MODEL[cfg.chatProvider]
  }

  private readHasKey(secrets?: SecretStore): AICapabilities['hasKey'] {
    return {
      anthropic: secrets ? secrets.has(SECRET_KEYS.anthropic) : false,
      openai: secrets ? secrets.has(SECRET_KEYS.openai) : false
    }
  }

  /**
   * Rebuild the chat backends IN PLACE from the latest config + secrets (e.g. after a BYOK key,
   * provider, or per-feature routing change in Settings) without replacing the AIService instance, so
   * every consumer that holds a reference keeps working. Embeddings are untouched. Re-probes + returns.
   */
  async reconfigure(cfg: AppConfig, secrets: SecretStore): Promise<boolean> {
    this.cfg = cfg
    this.secrets = secrets
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, cfg.ollamaModel, this.log)
    this.buildClouds(cfg, secrets)
    this.caps.chatModel = this.legacyModel(cfg)
    this.caps.contextWindow = contextWindowFor(this.caps.chatModel)
    this.caps.chatProvider = cfg.chatProvider
    this.caps.hasKey = this.readHasKey(secrets)
    this.chatChecked = false
    return this.refreshChatAvailability()
  }

  /**
   * (Re)build the cloud backend cache: one CloudProvider per cloud provider that has a key stored.
   * Each is constructed with that provider's default route model (the model on any aiRouting entry
   * pointing at it, else CLOUD_DEFAULT_MODEL[provider]); per-call routes still override via modelOverride.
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

  /** A sensible default model for a cloud provider: a configured route's model, else the built-in default. */
  private defaultModelFor(cfg: AppConfig, provider: 'anthropic' | 'openai'): string {
    for (const feature of AI_FEATURES) {
      const route = cfg.aiRouting[feature]
      if (route.provider === provider && route.model) return route.model
    }
    if (cfg.chatProvider === provider && cfg.chatModel) return cfg.chatModel
    return CLOUD_DEFAULT_MODEL[provider]
  }

  /**
   * Resolve the backend + model for a call, routed per feature. Unset feature → the legacy global
   * provider (cfg.chatProvider/chatModel). Ollama → the ollama client + the route model or ollamaModel.
   * Cloud → the cached CloudProvider (throws NoChatBackendError if no key) + the route model or default.
   */
  private resolveRoute(feature?: AiFeature): {
    backend: ChatBackend
    provider: ChatProvider
    model: string | null
  } {
    const route: AiRouteLike = feature
      ? this.cfg.aiRouting[feature]
      : { provider: this.cfg.chatProvider, model: this.cfg.chatProvider === 'ollama' ? null : this.cfg.chatModel }
    if (route.provider === 'ollama') {
      // The OllamaClient runs a single configured model (cfg.ollamaModel); it has no per-call model
      // switch, so a per-feature Ollama model would be advertised but never honored. Pin to the real
      // model so capabilities() and the actual call agree.
      return { backend: this.ollama, provider: 'ollama', model: this.cfg.ollamaModel }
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
    const { backend, model } = await this.resolveAvailable(opts?.feature)
    return backend.chat(messages, this.withModel(opts, model))
  }

  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const { backend, model } = await this.resolveAvailable(opts?.feature)
    yield* backend.chatStream(messages, this.withModel(opts, model))
  }

  /**
   * Native tool-use streaming for an agent loop. Routes via the feature (default 'agent'); the
   * resolved backend MUST be a tool-capable cloud provider — Ollama has no native tool use, so we
   * throw NoToolSupportError and the consumer drops the tool path.
   */
  async *chatWithToolsStream(
    messages: ToolChatMessage[],
    tools: ChatTool[],
    opts?: ChatOptions
  ): AsyncIterable<ToolStreamChunk> {
    const { backend, model } = await this.resolveAvailable(opts?.feature ?? 'agent')
    if (!backend.chatWithToolsStream) throw new NoToolSupportError()
    yield* backend.chatWithToolsStream(messages, tools, this.withModel(opts, model))
  }

  /**
   * Resolve a feature's route to a backend + verify that backend is reachable (re-probing when not
   * yet checked), throwing NoChatBackendError when it isn't so consumers fall back to heuristics.
   */
  private async resolveAvailable(
    feature?: AiFeature
  ): Promise<{ backend: ChatBackend; model: string | null }> {
    if (!this.chatChecked) await this.refreshChatAvailability()
    const { backend, provider, model } = this.resolveRoute(feature)
    let reachable = provider === 'ollama' ? this.ollamaReachable : this.cloudReachable.get(provider) === true
    if (!reachable) {
      // Don't latch a transient probe failure for the whole session. The boot-time probe can time out
      // (e.g. while the embedding model load hogs the CPU), which would otherwise mark a perfectly
      // healthy cloud backend unreachable forever. Re-probe THIS backend once, on demand, and recover.
      reachable = await backend.available()
      if (provider === 'ollama') this.ollamaReachable = reachable
      else this.cloudReachable.set(provider, reachable)
    }
    if (!reachable) throw new NoChatBackendError()
    return { backend, model }
  }

  /** Apply the resolved route model as modelOverride WITHOUT mutating the caller's opts object. */
  private withModel(opts: ChatOptions | undefined, model: string | null): ChatOptions | undefined {
    if (!model) return opts
    return { ...(opts ?? {}), modelOverride: model }
  }

  capabilities(): AICapabilities {
    return this.caps
  }

  /**
   * Probe every chat backend (Ollama + each keyed cloud provider) and cache per-backend reachability.
   * Refreshes the legacy top-level caps fields (reflecting the global chatProvider) + the per-feature
   * map. Returns true if ANY backend is reachable (the legacy single-return contract).
   */
  async refreshChatAvailability(): Promise<boolean> {
    this.chatChecked = true

    this.ollamaReachable = await this.ollama.available()
    this.cloudReachable.clear()
    for (const [provider, backend] of this.cloudByProvider) {
      this.cloudReachable.set(provider, await backend.available())
    }

    // Legacy top-level caps reflect the global chatProvider's reachability.
    const legacyAvailable =
      this.cfg.chatProvider === 'ollama'
        ? this.ollamaReachable
        : this.cloudReachable.get(this.cfg.chatProvider) === true
    this.caps.chatAvailable = legacyAvailable || this.ollamaReachable || [...this.cloudReachable.values()].some(Boolean)
    this.caps.chatProvider = this.cfg.chatProvider
    this.caps.supportsTools =
      this.cfg.chatProvider !== 'ollama' && this.cloudByProvider.has(this.cfg.chatProvider)
    this.caps.features = this.computeFeatures(this.cfg)

    return this.caps.chatAvailable
  }

  /** Resolve every AiFeature's route to a live status snapshot for the renderer to gate/label per feature. */
  private computeFeatures(cfg: AppConfig): Record<AiFeature, AiFeatureStatus> {
    const out = {} as Record<AiFeature, AiFeatureStatus>
    for (const feature of AI_FEATURES) {
      const route = cfg.aiRouting[feature]
      const cloud = route.provider !== 'ollama' ? this.cloudByProvider.has(route.provider) : false
      const model =
        route.provider === 'ollama'
          ? cfg.ollamaModel // single configured Ollama model; per-feature override isn't honored (see resolveRoute)
          : (route.model ?? CLOUD_DEFAULT_MODEL[route.provider])
      const available =
        route.provider === 'ollama'
          ? this.ollamaReachable
          : cloud && this.cloudReachable.get(route.provider) === true
      out[feature] = {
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
