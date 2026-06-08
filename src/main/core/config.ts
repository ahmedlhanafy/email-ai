import { app } from 'electron'
import { join } from 'path'
import { readFileSync, existsSync } from 'fs'
import type { ChatProvider, AiModelRole, AiRoute } from '@shared/domain/ai'
import { AI_MODEL_ROLES } from '@shared/domain/ai'
import type {
  ProviderMode,
  ThemePreference,
  QuietHours,
  SettingsView
} from '@shared/domain/settings'
import { DEFAULT_WRITER_PROMPT } from '@shared/domain/settings'
import { atomicWriteFileSync } from './atomic-write'

export type { ProviderMode, ThemePreference, QuietHours } from '@shared/domain/settings'

export interface AppConfig {
  /** Use seeded mock providers, or real Gmail/Graph adapters (which require OAuth setup). */
  providerMode: ProviderMode
  /** Ollama HTTP endpoint for on-device chat. */
  ollamaBaseUrl: string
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
   * Sync cutoff (epoch ms): mail older than this isn't synced. `null` = the rolling default window
   * (the last DEFAULT_SYNC_WINDOW_MONTHS months); a number is a user-pinned date. Changing it re-syncs
   * every account so newly in-/out-of-range mail is added/pruned.
   */
  syncSince: number | null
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
  /** Per-role provider+model routing. Each role resolves its backend independently here. */
  aiRouting: Record<AiModelRole, AiRoute>
  /** User-editable system prompt for the Writer role. `null` = use DEFAULT_WRITER_PROMPT. */
  writerPrompt: string | null
}

/**
 * Whether the current local time falls within the configured quiet-hours window. Minutes-since-
 * midnight, inclusive start / exclusive end; a window that wraps past midnight (start > end) is
 * handled. Disabled quiet-hours is never "in" the window. Single source of truth for all notifiers.
 */
export function inQuietHours(quietHours: QuietHours, now = new Date()): boolean {
  const { start, end, enabled } = quietHours
  if (!enabled) return false
  const m = now.getHours() * 60 + now.getMinutes()
  return start > end ? m >= start || m < end : m >= start && m < end
}

/** Whether OS notifications may be surfaced right now: globally enabled AND not inside quiet hours. */
export function canNotify(cfg: AppConfig, now = new Date()): boolean {
  return cfg.notificationsEnabled && !inQuietHours(cfg.quietHours, now)
}

/** Built-in default model for each cloud provider, used when an AiRoute's model is null. */
export const CLOUD_DEFAULT_MODEL: Record<'anthropic' | 'openai', string> = {
  anthropic: 'claude-sonnet-4-6',
  openai: 'gpt-5.4'
}

/** Conservative on-device default when an Ollama route has no model pinned (and we haven't probed yet). */
export const OLLAMA_FALLBACK_MODEL = 'llama3.2:3b'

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
  embeddingModel: 'Xenova/bge-small-en-v1.5',
  embeddingDim: 384,
  quietHours: { start: 22 * 60, end: 8 * 60, enabled: true },
  notificationsEnabled: true,
  theme: 'system',
  composeInNewWindow: false,
  autoSuggestReplies: true,
  syncSince: null,
  labelSince: null,
  listLabels: null,
  logLevel: 'info',
  aiRouting: {
    // Frontier by default — Companion + ask/brief need quality and (for Companion) tool use. Falls
    // back to Ollama silently if no Anthropic key is set, except the Companion which surfaces a
    // "needs cloud" hint.
    agent: { provider: 'anthropic', model: null },
    // User-voice drafting also defaults to frontier so smart-reply/auto-draft sound coherent. Same
    // silent-fallback behavior as 'agent'.
    writer: { provider: 'anthropic', model: null },
    // Cheap classification stays on-device by default (privacy + cost).
    small: { provider: 'ollama', model: null }
  },
  writerPrompt: null
}

/**
 * Legacy per-feature route key, used only by the migration in load(). The current shape is the 3-role
 * Record<AiModelRole, AiRoute>; older config.json files keyed by feature get collapsed below.
 */
type LegacyFeatureKey = 'labeling' | 'brief' | 'agent' | 'ask' | 'reply'

/** How old per-feature routes collapse into the new 3-role shape. */
const FEATURE_TO_ROLE: Record<LegacyFeatureKey, AiModelRole> = {
  labeling: 'small',
  brief: 'agent',
  agent: 'agent',
  ask: 'agent',
  reply: 'writer'
}

export class ConfigStore {
  private file: string
  private current: AppConfig

  constructor() {
    this.file = join(app.getPath('userData'), 'config.json')
    this.current = this.load()
  }

  private load(): AppConfig {
    let fromDisk: Record<string, unknown> = {}
    if (existsSync(this.file)) {
      try {
        fromDisk = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>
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

    // Carry forward only the known AppConfig keys; the rest (chatProvider/chatModel/ollamaModel from
    // the pre-roles layout, or stray unknown keys) are discarded silently. Migration uses the raw map
    // to seed the agent route from the dropped chatProvider/chatModel when no aiRouting was stored.
    const known = pickKnown(fromDisk)
    const merged: AppConfig = { ...DEFAULTS, ...known, ...env }
    merged.quietHours = normalizeQuietHours(known.quietHours, merged.quietHours)
    // Guard against a corrupt persisted cutoff (e.g. a string or NaN) → fall back to the rolling default.
    merged.syncSince =
      typeof merged.syncSince === 'number' && Number.isFinite(merged.syncSince) ? merged.syncSince : null
    merged.labelSince =
      typeof merged.labelSince === 'number' && Number.isFinite(merged.labelSince) ? merged.labelSince : null
    // Guard the list-label allowlist: keep only a string[] (drop NaN/objects), else fall back to null (= all).
    merged.listLabels = Array.isArray(known.listLabels)
      ? known.listLabels.filter((n): n is string => typeof n === 'string')
      : null
    merged.aiRouting = migrateRouting(fromDisk)
    merged.writerPrompt = typeof known.writerPrompt === 'string' ? known.writerPrompt : null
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
      embeddingModel: c.embeddingModel,
      embeddingDim: c.embeddingDim,
      quietHours: { ...c.quietHours },
      notificationsEnabled: c.notificationsEnabled,
      theme: c.theme,
      composeInNewWindow: c.composeInNewWindow,
      autoSuggestReplies: c.autoSuggestReplies,
      syncSince: c.syncSince,
      labelSince: c.labelSince,
      listLabels: c.listLabels === null ? null : [...c.listLabels],
      aiRouting: deepCopyRouting(c.aiRouting),
      writerPrompt: c.writerPrompt
    }
  }

  update(patch: Partial<Omit<AppConfig, 'aiRouting'>> & { aiRouting?: Partial<Record<AiModelRole, AiRoute>> }): AppConfig {
    const { aiRouting: routingPatch, ...rest } = patch
    this.current = { ...this.current, ...rest }
    // Per-role merge: a single-role change must not blow away the other roles' routes.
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

  /** The Writer-role prompt to actually use (custom override or the built-in default). */
  effectiveWriterPrompt(): string {
    const p = this.current.writerPrompt
    return typeof p === 'string' && p.trim().length > 0 ? p : DEFAULT_WRITER_PROMPT
  }
}

/**
 * Pick only the keys that map to AppConfig from a raw disk object, dropping unknowns (e.g. the
 * legacy chatProvider/chatModel/ollamaModel left over from the pre-roles layout). Returning a
 * `Partial<AppConfig>` lets the merge in load() stay strictly typed.
 */
function pickKnown(raw: Record<string, unknown>): Partial<AppConfig> {
  const out: Partial<AppConfig> = {}
  // Coerce-on-read: each branch validates type so a corrupt disk file can't poison merged config.
  if (typeof raw.providerMode === 'string' && (raw.providerMode === 'mock' || raw.providerMode === 'real')) {
    out.providerMode = raw.providerMode
  }
  if (typeof raw.ollamaBaseUrl === 'string') out.ollamaBaseUrl = raw.ollamaBaseUrl
  if (typeof raw.embeddingModel === 'string') out.embeddingModel = raw.embeddingModel
  if (typeof raw.embeddingDim === 'number') out.embeddingDim = raw.embeddingDim
  if (raw.quietHours && typeof raw.quietHours === 'object') out.quietHours = raw.quietHours as QuietHours
  if (typeof raw.notificationsEnabled === 'boolean') out.notificationsEnabled = raw.notificationsEnabled
  if (raw.theme === 'system' || raw.theme === 'light' || raw.theme === 'dark') out.theme = raw.theme
  if (typeof raw.composeInNewWindow === 'boolean') out.composeInNewWindow = raw.composeInNewWindow
  if (typeof raw.autoSuggestReplies === 'boolean') out.autoSuggestReplies = raw.autoSuggestReplies
  if (typeof raw.syncSince === 'number' || raw.syncSince === null) out.syncSince = raw.syncSince
  if (typeof raw.labelSince === 'number' || raw.labelSince === null) out.labelSince = raw.labelSince
  if (Array.isArray(raw.listLabels) || raw.listLabels === null) out.listLabels = raw.listLabels as string[] | null
  if (
    raw.logLevel === 'silly' ||
    raw.logLevel === 'debug' ||
    raw.logLevel === 'info' ||
    raw.logLevel === 'warn' ||
    raw.logLevel === 'error'
  ) {
    out.logLevel = raw.logLevel
  }
  if (typeof raw.writerPrompt === 'string' || raw.writerPrompt === null) {
    out.writerPrompt = raw.writerPrompt as string | null
  }
  return out
}

/**
 * Migrate (or accept) the persisted aiRouting into the current 3-role shape.
 *  - New shape ({agent,writer,small}): used as-is for any keys present; missing roles fall back to
 *    DEFAULTS.aiRouting.
 *  - Old per-feature shape ({labeling,brief,agent,ask,reply}): collapsed via FEATURE_TO_ROLE. When
 *    multiple features map to the same role, the first non-default wins (FEATURE_TO_ROLE order, with
 *    "agent" feature taking precedence for the agent role since it's the strictest).
 *  - No aiRouting persisted at all: seed the agent role from the legacy chatProvider/chatModel pair so
 *    a long-running user keeps their model. The writer role inherits the same; small stays Ollama.
 */
function migrateRouting(raw: Record<string, unknown>): Record<AiModelRole, AiRoute> {
  const stored = (raw.aiRouting ?? null) as Record<string, AiRoute> | null
  const out: Record<AiModelRole, AiRoute> = {
    agent: { ...DEFAULTS.aiRouting.agent },
    writer: { ...DEFAULTS.aiRouting.writer },
    small: { ...DEFAULTS.aiRouting.small }
  }

  if (stored && typeof stored === 'object') {
    // New shape passes through directly when any of our role keys are present.
    const hasNewShape = AI_MODEL_ROLES.some((r) => isAiRoute(stored[r]))
    if (hasNewShape) {
      for (const role of AI_MODEL_ROLES) {
        if (isAiRoute(stored[role])) out[role] = { ...stored[role] }
      }
      seedFromLegacyChat(raw, out)
      return out
    }

    // Old per-feature shape: collapse. We prefer the more "agentic" feature when several feed the same
    // role (e.g. agent role takes 'agent' before 'ask'/'brief'); writer role takes 'reply'; small
    // takes 'labeling'.
    const featureOrder: Record<AiModelRole, LegacyFeatureKey[]> = {
      agent: ['agent', 'ask', 'brief'],
      writer: ['reply'],
      small: ['labeling']
    }
    for (const role of AI_MODEL_ROLES) {
      for (const f of featureOrder[role]) {
        const r = stored[f]
        if (isAiRoute(r)) {
          out[role] = { ...r }
          break
        }
      }
    }
    seedFromLegacyChat(raw, out)
    return out
  }

  seedFromLegacyChat(raw, out)
  return out
}

/**
 * When the disk file has no aiRouting at all but DOES have the pre-roles chatProvider/chatModel, seed
 * the agent + writer roles with that pair so a long-running user's chat backend choice survives. The
 * small role stays at its on-device default. Idempotent: only fires when a role still holds DEFAULTS.
 */
function seedFromLegacyChat(raw: Record<string, unknown>, out: Record<AiModelRole, AiRoute>): void {
  const provider = raw.chatProvider
  if (provider !== 'ollama' && provider !== 'anthropic' && provider !== 'openai') return
  const model = typeof raw.chatModel === 'string' && raw.chatModel.trim().length > 0 ? raw.chatModel : null
  const seeded: AiRoute = provider === 'ollama' ? { provider: 'ollama', model: null } : { provider, model }
  for (const role of ['agent', 'writer'] as const) {
    if (sameRoute(out[role], DEFAULTS.aiRouting[role])) out[role] = { ...seeded }
  }
}

function isAiRoute(v: unknown): v is AiRoute {
  if (!v || typeof v !== 'object') return false
  const r = v as Partial<AiRoute>
  return (
    (r.provider === 'ollama' || r.provider === 'anthropic' || r.provider === 'openai') &&
    (r.model === null || typeof r.model === 'string')
  )
}

function sameRoute(a: AiRoute, b: AiRoute): boolean {
  return a.provider === b.provider && a.model === b.model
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
function deepCopyRouting(routing: Record<AiModelRole, AiRoute>): Record<AiModelRole, AiRoute> {
  const out = {} as Record<AiModelRole, AiRoute>
  for (const role of AI_MODEL_ROLES) {
    out[role] = { ...routing[role] }
  }
  return out
}

function clampMinutes(v: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback
  return Math.min(1439, Math.max(0, Math.round(v)))
}
