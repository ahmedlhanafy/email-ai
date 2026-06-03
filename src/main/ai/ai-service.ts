import type { AppConfig } from '../core/config'
import type { AppPaths } from '../core/paths'
import type { Logger } from '../core/logger'
import {
  NoChatBackendError,
  type AICapabilities,
  type AIService,
  type ChatMessage,
  type ChatOptions,
  type EmbedBackend
} from './types'
import { HashEmbedder } from './embedder-hash'
import { TransformersEmbedder } from './embedder-transformers'
import { OllamaClient } from './ollama-client'

export interface OnDeviceAIOptions {
  /** 'auto' tries transformers.js then falls back to hash; 'hash' forces the offline embedder. */
  embedBackend?: 'auto' | 'hash'
}

/**
 * Default on-device AI implementation. Embeddings: transformers.js (fallback: deterministic hash).
 * Chat/labeling: Ollama HTTP (consumers provide heuristic fallbacks when unavailable).
 */
export class OnDeviceAI implements AIService {
  private hash: HashEmbedder
  private transformers: TransformersEmbedder | null
  private ollama: OllamaClient
  private caps: AICapabilities
  private chatChecked = false

  constructor(
    cfg: AppConfig,
    paths: AppPaths,
    private log: Logger,
    opts?: OnDeviceAIOptions
  ) {
    this.hash = new HashEmbedder(cfg.embeddingDim)
    this.transformers =
      opts?.embedBackend === 'hash'
        ? null
        : new TransformersEmbedder(cfg.embeddingModel, paths.modelCache, log)
    this.ollama = new OllamaClient(cfg.ollamaBaseUrl, cfg.ollamaModel, log)
    this.caps = {
      embedModel: this.transformers ? cfg.embeddingModel : 'hash-fallback',
      embedDim: cfg.embeddingDim,
      embedBackend: this.transformers ? 'transformers' : 'hash',
      chatModel: cfg.ollamaModel,
      chatAvailable: false
    }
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
      }
    }
    return this.hash.embed(texts)
  }

  async chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
    if (!this.chatChecked || !this.caps.chatAvailable) {
      const ok = await this.refreshChatAvailability()
      if (!ok) throw new NoChatBackendError()
    }
    return this.ollama.chat(messages, opts)
  }

  capabilities(): AICapabilities {
    return this.caps
  }

  async refreshChatAvailability(): Promise<boolean> {
    this.chatChecked = true
    this.caps.chatAvailable = await this.ollama.available()
    return this.caps.chatAvailable
  }

  private setEmbedBackend(b: EmbedBackend): void {
    this.caps.embedBackend = b
  }
}
