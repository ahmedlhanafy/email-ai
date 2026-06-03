import type { AppConfig } from '../core/config'
import type { AppPaths } from '../core/paths'
import type { Logger } from '../core/logger'
import type { SecretStore } from '../core/secret-store'
import {
  NoChatBackendError,
  type AICapabilities,
  type AIService,
  type ChatBackend,
  type ChatChunk,
  type ChatMessage,
  type ChatOptions,
  type ChatProvider,
  type EmbedBackend
} from './types'
import { HashEmbedder } from './embedder-hash'
import { TransformersEmbedder } from './embedder-transformers'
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
}

/** SecretStore keys for cloud BYOK chat keys. Write-only from the renderer; never read back out. */
export const SECRET_KEYS: Record<'anthropic' | 'openai', string> = {
  anthropic: 'ai:anthropic:key',
  openai: 'ai:openai:key'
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
  private transformers: TransformersEmbedder | null
  private ollama: OllamaClient
  /** The configured cloud backend, if chatProvider is cloud AND a key exists. Null otherwise. */
  private cloud: CloudProvider | null
  private caps: AICapabilities
  private chatChecked = false
  /** Backend chat() currently resolves to after the last availability probe. */
  private activeBackend: ChatBackend
  private activeProvider: ChatProvider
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
    this.secrets = secrets
    this.onModelProgress = opts?.onModelProgress
    this.hash = new HashEmbedder(cfg.embeddingDim)
    this.transformers =
      opts?.embedBackend === 'hash'
        ? null
        : new TransformersEmbedder(cfg.embeddingModel, paths.modelCache, log, (p) =>
            this.onModelProgress?.(p)
          )
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, cfg.ollamaModel, log)

    // Build the cloud backend only when configured + keyed. Keys are read here once and held in the
    // backend; they are NEVER surfaced through capabilities() or any IPC response.
    this.cloud = this.buildCloud(cfg, secrets)
    // Start optimistic on the configured provider; refreshChatAvailability() resolves the real one.
    this.activeProvider = this.cloud ? this.cloud.kind : 'ollama'
    this.activeBackend = this.cloud ?? this.ollama

    this.caps = {
      embedModel: this.transformers ? cfg.embeddingModel : 'hash-fallback',
      embedDim: cfg.embeddingDim,
      embedBackend: this.transformers ? 'transformers' : 'hash',
      chatModel: this.cloud ? cfg.chatModel : cfg.ollamaModel,
      chatAvailable: false,
      chatProvider: this.activeProvider,
      supportsStreaming: true,
      supportsTools: this.cloud ? this.cloud.supportsTools : false,
      hasKey: this.readHasKey(secrets)
    }
  }

  private readHasKey(secrets?: SecretStore): AICapabilities['hasKey'] {
    return {
      anthropic: secrets ? secrets.has(SECRET_KEYS.anthropic) : false,
      openai: secrets ? secrets.has(SECRET_KEYS.openai) : false
    }
  }

  /**
   * Rebuild the chat backend IN PLACE from the latest config + secrets (e.g. after a BYOK key or
   * provider change in Settings) without replacing the AIService instance, so every consumer that
   * holds a reference keeps working. Embeddings are untouched. Re-probes availability and returns it.
   */
  async reconfigure(cfg: AppConfig, secrets: SecretStore): Promise<boolean> {
    this.secrets = secrets
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, cfg.ollamaModel, this.log)
    this.cloud = this.buildCloud(cfg, secrets)
    this.activeProvider = this.cloud ? this.cloud.kind : 'ollama'
    this.activeBackend = this.cloud ?? this.ollama
    this.caps.chatModel = this.cloud ? cfg.chatModel : cfg.ollamaModel
    this.caps.chatProvider = this.activeProvider
    this.caps.supportsTools = this.cloud ? this.cloud.supportsTools : false
    this.caps.hasKey = this.readHasKey(secrets)
    this.chatChecked = false
    return this.refreshChatAvailability()
  }

  private buildCloud(cfg: AppConfig, secrets?: SecretStore): CloudProvider | null {
    if (cfg.chatProvider === 'ollama') return null
    if (!secrets) return null
    const key = secrets.get(SECRET_KEYS[cfg.chatProvider])
    if (!key) {
      this.log.warn(`chatProvider=${cfg.chatProvider} but no API key in SecretStore; using Ollama`)
      return null
    }
    return new CloudProvider(cfg.chatProvider, key, cfg.chatModel, this.log)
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
    const backend = await this.ensureBackend()
    return backend.chat(messages, opts)
  }

  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const backend = await this.ensureBackend()
    yield* backend.chatStream(messages, opts)
  }

  /**
   * Resolve the live chat backend, applying the fallback chain cloud -> Ollama. Re-probes when not
   * yet checked or when the previously-active backend went away. Throws NoChatBackendError when
   * nothing is reachable so consumers drop to their deterministic fallbacks.
   */
  private async ensureBackend(): Promise<ChatBackend> {
    if (!this.chatChecked || !this.caps.chatAvailable) {
      const ok = await this.refreshChatAvailability()
      if (!ok) throw new NoChatBackendError()
    }
    return this.activeBackend
  }

  capabilities(): AICapabilities {
    return this.caps
  }

  /**
   * Probe the configured chat backend, falling back cloud -> Ollama. Updates activeBackend/caps to
   * reflect what chat() will actually use. Returns false only when NO backend is reachable.
   */
  async refreshChatAvailability(): Promise<boolean> {
    this.chatChecked = true

    if (this.cloud && (await this.cloud.available())) {
      this.activeBackend = this.cloud
      this.activeProvider = this.cloud.kind
      this.caps.supportsTools = this.cloud.supportsTools
      return this.markChat(true)
    }
    if (this.cloud) {
      this.log.warn(`cloud chat (${this.cloud.kind}) unhealthy/unauthorized; falling back to Ollama`)
    }

    if (await this.ollama.available()) {
      this.activeBackend = this.ollama
      this.activeProvider = 'ollama'
      this.caps.supportsTools = false
      return this.markChat(true)
    }
    return this.markChat(false)
  }

  private markChat(available: boolean): boolean {
    this.caps.chatAvailable = available
    this.caps.chatProvider = this.activeProvider
    return available
  }

  private setEmbedBackend(b: EmbedBackend): void {
    this.caps.embedBackend = b
  }
}
