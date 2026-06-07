import { app } from 'electron'
import { join } from 'path'
import { readFileSync, existsSync } from 'fs'
import type { ChatProvider, AiFeature, AiRoute } from '@shared/domain/ai'
import { AI_FEATURES } from '@shared/domain/ai'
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
  /** When true, opening an inbox thread awaiting your reply auto-drafts an inline editable AI reply. */
  autoSuggestReplies: boolean
  /**
   * AI-labeling cutoff: mail OLDER than this epoch-ms instant is not auto-labeled by the AI taxonomy.
   * Sync always pulls full history; this only gates labeling. `null` means "no explicit date set" →
   * a rolling default window of the last DEFAULT_LABEL_WINDOW_MONTHS months (see effectiveLabelSince).
   * Changing this re-runs labeling backfill so newly-in-range mail picks up labels.
   */
  labelSince: number | null
  /**
   * AI label names shown as badges on inbox list rows. `null` = show every AI label; an array
   * restricts the rows to those names. Purely a renderer display preference (no sync/AI side effects).
   */
  listLabels: string[] | null
  logLevel: 'silly' | 'debug' | 'info' | 'warn' | 'error'
  /** Per-feature provider+model routing. Each AI feature resolves its backend independently here. */
  aiRouting: Record<AiFeature, AiRoute>
}

/** Built-in default model for each cloud provider, used when an AiRoute's model is null. */
export const CLOUD_DEFAULT_MODEL: Record<'anthropic' | 'openai', string> = {
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-5.4'
}

/** Default label window when the user hasn't pinned a cutoff date: the last N calendar months. */
export const DEFAULT_LABEL_WINDOW_MONTHS = 3

/** The rolling default labeling cutoff (now minus DEFAULT_LABEL_WINDOW_MONTHS) as epoch ms. */
export function defaultLabelSince(now = Date.now()): number {
  const d = new Date(now)
  d.setMonth(d.getMonth() - DEFAULT_LABEL_WINDOW_MONTHS)
  return d.getTime()
}

/** Resolve the stored (possibly null) labeling cutoff to a concrete epoch-ms instant. */
export function effectiveLabelSince(labelSince: number | null, now = Date.now()): number {
  return typeof labelSince === 'number' && Number.isFinite(labelSince)
    ? labelSince
    : defaultLabelSince(now)
}

const DEFAULTS: AppConfig = {
  providerMode: 'mock',
  ollamaBaseUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2:3b',
  chatProvider: 'ollama',
  chatModel: 'claude-sonnet-4-6',
  embeddingModel: 'Xenova/bge-small-en-v1.5',
  embeddingDim: 384,
  quietHours: { start: 22 * 60, end: 8 * 60, enabled: true },
  notificationsEnabled: true,
  theme: 'system',
  composeInNewWindow: false,
  autoSuggestReplies: true,
  labelSince: null,
  listLabels: null,
  logLevel: 'info',
  aiRouting: {
    labeling: { provider: 'ollama', model: null },
    ask: { provider: 'ollama', model: null },
    reply: { provider: 'ollama', model: null },
    brief: { provider: 'anthropic', model: null },
    agent: { provider: 'anthropic', model: null }
  }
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
    // Guard against a corrupt persisted cutoff (e.g. a string or NaN) → fall back to the rolling default.
    merged.labelSince =
      typeof merged.labelSince === 'number' && Number.isFinite(merged.labelSince) ? merged.labelSince : null
    // Guard the list-label allowlist: keep only a string[] (drop NaN/objects), else fall back to null (= all).
    merged.listLabels = Array.isArray(fromDisk.listLabels)
      ? fromDisk.listLabels.filter((n): n is string => typeof n === 'string')
      : null
    // Migrate aiRouting: old config.json predates per-feature routing and has no aiRouting at all.
    // Backfill any missing feature (or the whole map) from DEFAULTS so every AI_FEATURES key is present.
    const storedRouting = (fromDisk.aiRouting ?? {}) as Partial<Record<AiFeature, AiRoute>>
    const routing = {} as Record<AiFeature, AiRoute>
    for (const feature of AI_FEATURES) {
      routing[feature] = storedRouting[feature] ?? DEFAULTS.aiRouting[feature]
    }
    merged.aiRouting = routing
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
      // providerMode is intentionally NOT exposed here — it's a deploy/dev config knob driven by the
      // PROVIDER_MODE env var (see load() above), not a user-facing setting.
      ollamaBaseUrl: c.ollamaBaseUrl,
      ollamaModel: c.ollamaModel,
      chatProvider: c.chatProvider,
      chatModel: c.chatModel,
      embeddingModel: c.embeddingModel,
      embeddingDim: c.embeddingDim,
      quietHours: { ...c.quietHours },
      notificationsEnabled: c.notificationsEnabled,
      theme: c.theme,
      composeInNewWindow: c.composeInNewWindow,
      autoSuggestReplies: c.autoSuggestReplies,
      labelSince: c.labelSince,
      listLabels: c.listLabels === null ? null : [...c.listLabels],
      aiRouting: deepCopyRouting(c.aiRouting)
    }
  }

  update(patch: Partial<Omit<AppConfig, 'aiRouting'>> & { aiRouting?: Partial<Record<AiFeature, AiRoute>> }): AppConfig {
    const { aiRouting: routingPatch, ...rest } = patch
    this.current = { ...this.current, ...rest }
    // Per-feature merge: a single-feature change must not blow away the other features' routes.
    if (routingPatch) {
      this.current.aiRouting = { ...this.current.aiRouting, ...routingPatch }
    }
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

/** Deep-copy the routing map so safeView callers can't mutate the ConfigStore's internal state. */
function deepCopyRouting(routing: Record<AiFeature, AiRoute>): Record<AiFeature, AiRoute> {
  const out = {} as Record<AiFeature, AiRoute>
  for (const feature of AI_FEATURES) {
    out[feature] = { ...routing[feature] }
  }
  return out
}

function clampMinutes(v: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  return Math.min(1439, Math.max(0, Math.round(v)))
}
