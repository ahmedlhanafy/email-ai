import { z } from 'zod'
import type { AppContainer } from '../../core/service-container'
import type { AppConfig } from '../../core/config'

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

// Every field optional (partial patch); .strict() rejects unknown keys so the renderer can't smuggle
// in config fields (e.g. embeddingDim/logLevel) that aren't user-settable here.
const settingsPatchSchema = z
  .object({
    providerMode: z.enum(['mock', 'real']),
    ollamaBaseUrl: z.string().url(),
    ollamaModel: z.string().min(1),
    chatProvider: z.enum(['ollama', 'anthropic', 'openai']),
    chatModel: z.string().min(1),
    embeddingModel: z.string().min(1),
    embeddingDim: z.number().int().positive(),
    quietHours: quietHoursSchema,
    notificationsEnabled: z.boolean(),
    theme: z.enum(['system', 'light', 'dark'])
  })
  .strict()
  .partial()

// Config keys whose change requires rebuilding the chat backend (re-resolve provider/model/endpoint).
const AI_FIELDS = [
  'chatProvider',
  'chatModel',
  'ollamaBaseUrl',
  'ollamaModel',
  'providerMode'
] as const

export function registerSettingsHandlers(c: AppContainer): void {
  c.registry.handle('settings:get', () => c.config.safeView())

  c.registry.handle('settings:set', async ({ patch }) => {
    const parsed = settingsPatchSchema.parse(patch)
    // Narrow to the AppConfig subset (validated shape is structurally a Partial<AppConfig>).
    const update = parsed as Partial<AppConfig>
    c.config.update(update)

    // Re-resolve the chat backend only when an AI-relevant field actually changed.
    if (AI_FIELDS.some((f) => f in parsed)) {
      await c.ai.reconfigure(c.config.get(), c.secrets)
    }
    // quietHours / notificationsEnabled / theme need no explicit re-arm: the heartbeat/snooze sweeps
    // read config live each tick, and theme is renderer-applied.
    return c.config.safeView()
  })

  c.registry.handle('settings:getSignature', ({ accountId }) => {
    const account = c.repos.accounts.get(accountId)
    return { signature: account?.signature ?? null }
  })

  c.registry.handle('settings:setSignature', ({ accountId, signature }) => {
    const account = c.repos.accounts.get(accountId)
    if (!account) throw new Error('account not found')
    c.repos.accounts.setSignature(accountId, signature)
    return { ok: true as const }
  })
}
