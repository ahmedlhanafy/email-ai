import { app } from 'electron'
import { join } from 'path'
import { readFileSync, existsSync } from 'fs'
import type { ChatProvider } from '@shared/domain/ai'
import type {
  ProviderMode,
  ThemePreference,
  QuietHours,
  SettingsView
} from '@shared/domain/settings'
import { atomicWriteFileSync } from './atomic-write'

export type { ProviderMode, ThemePreference, QuietHours } from '@shared/domain/settings'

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
  /** Quiet hours for nudges: minutes-since-midnight, inclusive start, exclusive end, gated by enabled. */
  quietHours: QuietHours
  /** Whether OS notifications (nudges/reminders/snooze-return) are surfaced at all. */
  notificationsEnabled: boolean
  /** UI theme preference; 'system' follows the OS. Persisted here for the renderer to read on boot. */
  theme: ThemePreference
  /** When true, "New Message" opens a detached compose window instead of the in-app overlay. */
  composeInNewWindow: boolean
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
  quietHours: { start: 22 * 60, end: 8 * 60, enabled: true },
  notificationsEnabled: true,
  theme: 'system',
  composeInNewWindow: false,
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
    const merged = { ...DEFAULTS, ...fromDisk, ...env }
    merged.quietHours = normalizeQuietHours(fromDisk.quietHours, merged.quietHours)
    return merged
  }

  get(): AppConfig {
    return this.current
  }

  /**
   * Renderer-safe projection: the settings the UI may read. Carries NO secrets/keys (BYOK key
   * presence is exposed only as the hasKey booleans on 'ai:status'). Backs the 'settings:get' handler.
   */
  safeView(): SettingsView {
    const c = this.current
    return {
      providerMode: c.providerMode,
      ollamaBaseUrl: c.ollamaBaseUrl,
      ollamaModel: c.ollamaModel,
      chatProvider: c.chatProvider,
      chatModel: c.chatModel,
      embeddingModel: c.embeddingModel,
      embeddingDim: c.embeddingDim,
      quietHours: { ...c.quietHours },
      notificationsEnabled: c.notificationsEnabled,
      theme: c.theme,
      composeInNewWindow: c.composeInNewWindow
    }
  }

  update(patch: Partial<AppConfig>): AppConfig {
    this.current = { ...this.current, ...patch }
    try {
      // Atomic write: a crash mid-write can never corrupt config.json (old or new, never partial).
      atomicWriteFileSync(this.file, JSON.stringify(this.current, null, 2))
    } catch {
      // best-effort persistence
    }
    return this.current
  }
}

/**
 * Coerce a (possibly legacy or partial) persisted quietHours into the current minutes-based shape.
 * Pre-minutes configs stored `start`/`end` as whole hours (0..23); detect that (both <= 24 and
 * `enabled` absent) and scale to minutes so existing users keep their window.
 */
function normalizeQuietHours(
  fromDisk: Partial<AppConfig>['quietHours'] | undefined,
  fallback: QuietHours
): QuietHours {
  if (!fromDisk || typeof fromDisk !== 'object') return fallback
  const raw = fromDisk as Partial<QuietHours>
  const legacyHours =
    raw.enabled === undefined &&
    typeof raw.start === 'number' &&
    typeof raw.end === 'number' &&
    raw.start <= 24 &&
    raw.end <= 24
  const start = typeof raw.start === 'number' ? (legacyHours ? raw.start * 60 : raw.start) : fallback.start
  const end = typeof raw.end === 'number' ? (legacyHours ? raw.end * 60 : raw.end) : fallback.end
  return {
    start: clampMinutes(start, fallback.start),
    end: clampMinutes(end, fallback.end),
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled
  }
}

function clampMinutes(v: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  return Math.min(1439, Math.max(0, Math.round(v)))
}
