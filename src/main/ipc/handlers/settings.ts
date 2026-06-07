import { z } from 'zod'
import type { AppContainer } from '../../core/service-container'
import type { AppConfig } from '../../core/config'
import { AI_MODEL_ROLES } from '@shared/domain/ai'
import type { AiModelRole, AiRoute } from '@shared/domain/ai'

/**
 * Settings IPC. Exposes a renderer-safe view of AppConfig (NO secrets/keys) and a validated partial
 * update that persists atomically + applies side effects:
 *   - AI fields (ollamaBaseUrl/aiRouting) -> c.ai.reconfigure() rebuilds the chat backend in place
 *     and re-probes; a role whose cloud key is missing/unhealthy reports unavailable.
 *   - quietHours / notificationsEnabled are read LIVE by HeartbeatService/SnoozeEngine on each tick,
 *     so no explicit re-arm is needed.
 *   - theme is persisted only; the renderer reads + applies it.
 *   - writerPrompt is persisted only; smart-reply / compose-assist read it from config on each call.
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

// A single role's route: provider + model (null = use the provider's default model).
const aiRouteSchema = z
  .object({
    provider: z.enum(['ollama', 'anthropic', 'openai']),
    model: z.string().min(1).nullable()
  })
  .strict()

// Per-role routing patch: any subset of AI_MODEL_ROLES, each carrying a full AiRoute. The handler
// merges this per-role into config, so a single-role change can't blow away the others.
const aiRoutingSchema = z
  .object(Object.fromEntries(AI_MODEL_ROLES.map((r) => [r, aiRouteSchema])) as Record<AiModelRole, typeof aiRouteSchema>)
  .strict()
  .partial()

// Every field optional (partial patch); .strict() rejects unknown keys so the renderer can't smuggle
// in config fields (e.g. embeddingDim/logLevel) that aren't user-settable here.
const settingsPatchSchema = z
  .object({
    ollamaBaseUrl: z.string().url(),
    quietHours: quietHoursSchema,
    notificationsEnabled: z.boolean(),
    theme: z.enum(['system', 'light', 'dark']),
    composeInNewWindow: z.boolean(),
    autoSuggestReplies: z.boolean(),
    // Sync cutoff as epoch ms; null clears the pinned date back to the rolling default window.
    syncSince: z.number().int().nonnegative().nullable(),
    // AI-labeling cutoff as epoch ms; null clears the pinned date back to the rolling default window.
    labelSince: z.number().int().nonnegative().nullable(),
    // List-row AI label allowlist (names); null = show every AI label. No side effects — display only.
    listLabels: z.array(z.string()).nullable(),
    // Per-role provider+model routing (partial: only the changed roles).
    aiRouting: aiRoutingSchema,
    // User-editable Writer system prompt; null clears it back to DEFAULT_WRITER_PROMPT.
    writerPrompt: z.string().nullable()
  })
  .strict()
  .partial()

// Config keys whose change requires rebuilding the chat backend (re-resolve provider/model/endpoint
// and per-role routing).
const AI_FIELDS = ['ollamaBaseUrl', 'aiRouting'] as const

export function registerSettingsHandlers(c: AppContainer): void {
  c.registry.handle('settings:get', () => c.config.safeView())

  c.registry.handle('settings:set', async ({ patch }) => {
    const parsed = settingsPatchSchema.parse(patch)
    // Validated shape is structurally a Partial<AppConfig> with a per-role-partial aiRouting, exactly
    // what ConfigStore.update accepts (it merges aiRouting per-role so a single-role change can't
    // blow away the others).
    const prevSyncSince = c.config.get().syncSince
    const prevLabelSince = c.config.get().labelSince
    c.config.update(parsed as Partial<Omit<AppConfig, 'aiRouting'>> & { aiRouting?: Partial<Record<AiModelRole, AiRoute>> })

    // Re-resolve the chat backend only when an AI-relevant field actually changed.
    if (AI_FIELDS.some((f) => f in parsed)) {
      await c.ai.reconfigure(c.config.get(), c.secrets)
    }
    // A changed sync cutoff re-walks every account under the new window. Fire-and-forget so the
    // settings save returns promptly.
    if ('syncSince' in parsed && parsed.syncSince !== prevSyncSince) {
      void c.sync.syncAll().catch(() => {})
    }
    // A changed labeling cutoff: kick off a labeling backfill so any newly-in-range mail (widened
    // window) picks up an AI label. A narrowed window leaves existing labels alone — only new
    // backfill candidates are filtered. Fire-and-forget so the settings save returns promptly.
    if ('labelSince' in parsed && parsed.labelSince !== prevLabelSince) {
      void c.labeler.backfillUnlabeled().catch(() => {})
    }
    // quietHours / notificationsEnabled / theme / writerPrompt need no explicit re-arm: the
    // heartbeat/snooze sweeps read config live each tick, theme is renderer-applied, and writerPrompt
    // is read live by smart-reply/compose-assist on each call.
    return c.config.safeView()
  })

  c.registry.handle('settings:setSignature', ({ accountId, signature }) => {
    const account = c.repos.accounts.get(accountId)
    if (!account) throw new Error('account not found')
    c.repos.accounts.setSignature(accountId, signature)
    return { ok: true as const }
  })
}
