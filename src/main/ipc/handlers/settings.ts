import { z } from 'zod'
import type { AppContainer } from '../../core/service-container'
import type { AppConfig } from '../../core/config'
import { AI_FEATURES } from '@shared/domain/ai'
import type { AiFeature, AiRoute } from '@shared/domain/ai'

/**
 * Settings IPC. Exposes a renderer-safe view of AppConfig (NO secrets/keys) and a validated partial
 * update that persists atomically + applies side effects:
 *   - AI fields (chatProvider/chatModel/ollamaBaseUrl/ollamaModel/providerMode) -> c.ai.reconfigure()
 *     rebuilds the chat backend in place and re-probes; the active provider falls back to Ollama when
 *     a cloud key is missing/unhealthy.
 *   - quietHours / notificationsEnabled are read LIVE by HeartbeatService/SnoozeEngine on each tick,
 *     so no explicit re-arm is needed.
 *   - theme is persisted only; the renderer reads + applies it.
 * Plus per-account signatures, backed by AccountsRepo.
 */

// Minutes-since-midnight (0..1439). The renderer sends minutes so a user can pick e.g. 22:30.
const minuteOfDay = z.number().int().min(0).max(1439)

const quietHoursSchema = z
  .object({
    start: minuteOfDay,
    end: minuteOfDay,
    enabled: z.boolean()
  })
  .strict()

// A single feature's route: provider + model (null = use the provider's default model).
const aiRouteSchema = z
  .object({
    provider: z.enum(['ollama', 'anthropic', 'openai']),
    model: z.string().min(1).nullable()
  })
  .strict()

// Per-feature routing patch: any subset of AI_FEATURES, each carrying a full AiRoute. The handler
// merges this per-feature into config, so a single-feature change can't blow away the others.
const aiRoutingSchema = z
  .object(Object.fromEntries(AI_FEATURES.map((f) => [f, aiRouteSchema])) as Record<AiFeature, typeof aiRouteSchema>)
  .strict()
  .partial()

// Every field optional (partial patch); .strict() rejects unknown keys so the renderer can't smuggle
// in config fields (e.g. embeddingDim/logLevel) that aren't user-settable here.
const settingsPatchSchema = z
  .object({
    providerMode: z.enum(['mock', 'real']),
    ollamaBaseUrl: z.string().url(),
    ollamaModel: z.string().min(1),
    chatProvider: z.enum(['ollama', 'anthropic', 'openai']),
    chatModel: z.string().min(1),
    quietHours: quietHoursSchema,
    notificationsEnabled: z.boolean(),
    theme: z.enum(['system', 'light', 'dark']),
    composeInNewWindow: z.boolean(),
    // Sync cutoff as epoch ms; null clears the pinned date back to the rolling default window.
    syncSince: z.number().int().nonnegative().nullable(),
    // List-row AI label allowlist (names); null = show every AI label. No side effects — display only.
    listLabels: z.array(z.string()).nullable(),
    // Per-feature provider+model routing (partial: only the changed features).
    aiRouting: aiRoutingSchema
  })
  .strict()
  .partial()

// Config keys whose change requires rebuilding the chat backend (re-resolve provider/model/endpoint
// and per-feature routing).
const AI_FIELDS = [
  'chatProvider',
  'chatModel',
  'ollamaBaseUrl',
  'ollamaModel',
  'providerMode',
  'aiRouting'
] as const

export function registerSettingsHandlers(c: AppContainer): void {
  c.registry.handle('settings:get', () => c.config.safeView())

  c.registry.handle('settings:set', async ({ patch }) => {
    const parsed = settingsPatchSchema.parse(patch)
    // Validated shape is structurally a Partial<AppConfig> with a per-feature-partial aiRouting,
    // exactly what ConfigStore.update accepts (it merges aiRouting per-feature so a single-feature
    // change can't blow away the others).
    const prevSyncSince = c.config.get().syncSince
    c.config.update(parsed as Partial<Omit<AppConfig, 'aiRouting'>> & { aiRouting?: Partial<Record<AiFeature, AiRoute>> })

    // Re-resolve the chat backend only when an AI-relevant field actually changed.
    if (AI_FIELDS.some((f) => f in parsed)) {
      await c.ai.reconfigure(c.config.get(), c.secrets)
    }
    // A changed sync cutoff re-walks every account under the new window (adds widened history /
    // prunes mail now out of range). Fire-and-forget so the settings save returns promptly.
    if ('syncSince' in parsed && parsed.syncSince !== prevSyncSince) {
      void c.sync.resyncAll().catch(() => {})
    }
    // quietHours / notificationsEnabled / theme need no explicit re-arm: the heartbeat/snooze sweeps
    // read config live each tick, and theme is renderer-applied.
    return c.config.safeView()
  })

  c.registry.handle('settings:setSignature', ({ accountId, signature }) => {
    const account = c.repos.accounts.get(accountId)
    if (!account) throw new Error('account not found')
    c.repos.accounts.setSignature(accountId, signature)
    return { ok: true as const }
  })
}
