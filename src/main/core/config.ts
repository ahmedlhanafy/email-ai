import { app } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import type { ChatProvider } from '@shared/domain/ai'

export type ProviderMode = 'mock' | 'real'

export interface AppConfig {
  /** Use seeded mock providers, or real Gmail/Graph adapters (which require OAuth setup). */
  providerMode: ProviderMode
  /** Ollama HTTP endpoint for on-device chat. */
  ollamaBaseUrl: string
  /** Ollama model name used for chat/labeling when available. */
  ollamaModel: string
  /**
   * Which backend serves chat/labeling/ask/smart-reply. 'ollama' is the on-device default; cloud
   * options are OPT-IN BYOK and require a key in SecretStore (else AIService falls back to Ollama ->
   * heuristic). Embeddings are NEVER affected by this — they stay on-device.
   */
  chatProvider: ChatProvider
  /** Model id for the active chatProvider when it's a cloud provider (ignored for 'ollama'). */
  chatModel: string
  /** transformers.js embedding model id (HF hub). */
  embeddingModel: string
  /** Expected embedding dimension for the configured model (load-bearing for sqlite-vec). */
  embeddingDim: number
  /** Quiet hours for nudges (local 24h), inclusive start, exclusive end. */
  quietHours: { start: number; end: number }
  logLevel: 'silly' | 'debug' | 'info' | 'warn' | 'error'
}

const DEFAULTS: AppConfig = {
  providerMode: 'mock',
  ollamaBaseUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2:3b',
  chatProvider: 'ollama',
  chatModel: 'claude-3-5-haiku-latest',
  embeddingModel: 'Xenova/bge-small-en-v1.5',
  embeddingDim: 384,
  quietHours: { start: 22, end: 8 },
  logLevel: 'info'
}

export class ConfigStore {
  private file: string
  private current: AppConfig

  constructor() {
    this.file = join(app.getPath('userData'), 'config.json')
    this.current = this.load()
  }

  private load(): AppConfig {
    let fromDisk: Partial<AppConfig> = {}
    if (existsSync(this.file)) {
      try {
        fromDisk = JSON.parse(readFileSync(this.file, 'utf8'))
      } catch {
        fromDisk = {}
      }
    }
    // env overrides (dev convenience)
    const env: Partial<AppConfig> = {}
    if (process.env.PROVIDER_MODE === 'real' || process.env.PROVIDER_MODE === 'mock') {
      env.providerMode = process.env.PROVIDER_MODE
    }
    if (process.env.OLLAMA_BASE_URL) env.ollamaBaseUrl = process.env.OLLAMA_BASE_URL
    return { ...DEFAULTS, ...fromDisk, ...env }
  }

  get(): AppConfig {
    return this.current
  }

  update(patch: Partial<AppConfig>): AppConfig {
    this.current = { ...this.current, ...patch }
    try {
      writeFileSync(this.file, JSON.stringify(this.current, null, 2), 'utf8')
    } catch {
      // best-effort persistence
    }
    return this.current
  }
}
