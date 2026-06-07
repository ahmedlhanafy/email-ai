import type { AiModelRole, AiRoute } from './ai'

/** Use seeded mock providers, or real Gmail/Graph adapters (which require OAuth setup). */
export type ProviderMode = 'mock' | 'real'
/** UI theme preference; 'system' follows the OS. */
export type ThemePreference = 'system' | 'light' | 'dark'

/**
 * Quiet-hours window for OS notifications. `start`/`end` are MINUTES-since-midnight (local, 0..1439)
 * so a user can pick e.g. 22:30, not just whole hours. Inclusive of `start`, exclusive of `end`;
 * the window wraps midnight when start > end. `enabled` gates the whole feature.
 */
export interface QuietHours {
  start: number
  end: number
  enabled: boolean
}

/**
 * Default Writer-role system prompt. Set the user-voice / tone / style for on-behalf drafting (smart
 * reply, auto-draft, compose-assist). Augments the structural "never fabricate / output body only"
 * guardrails baked into the reply/compose services — those are correctness rules and stay fixed.
 */
export const DEFAULT_WRITER_PROMPT =
  'You draft email replies and other email content on behalf of the user. Match a professional, ' +
  'concise tone — typically 2-4 sentences, warm but to the point. Use ONLY facts present in the ' +
  'thread or instruction context (names, dates, prior commitments, specific requests). Do not invent ' +
  'facts, numbers, links, or commitments. If the request is ambiguous, ask for clarification instead ' +
  'of guessing.'

/**
 * The renderer-safe projection of AppConfig returned by 'settings:get'. It deliberately carries NO
 * secrets/keys — whether a cloud API key is stored is exposed only as the `hasKey` booleans on
 * 'ai:status' (AICapabilities). Embedding model/dim are read-only here (a switch needs a re-index,
 * which isn't a settings concern).
 */
export interface SettingsView {
  /** Ollama HTTP endpoint for on-device chat. The per-role Ollama model is picked in aiRouting. */
  ollamaBaseUrl: string
  embeddingModel: string
  embeddingDim: number
  quietHours: QuietHours
  notificationsEnabled: boolean
  theme: ThemePreference
  /** When true, "New Message" opens a detached compose window instead of the in-app overlay. */
  composeInNewWindow: boolean
  /** When true, opening an inbox thread awaiting your reply auto-drafts an inline editable AI reply. */
  autoSuggestReplies: boolean
  /**
   * Sync cutoff (epoch ms): mail older than this isn't synced. `null` = the rolling default window
   * (the last few months); a number is a user-pinned date. Changing it re-syncs every account.
   */
  syncSince: number | null
  /**
   * AI-labeling cutoff (epoch ms): mail older than this isn't auto-labeled by the AI taxonomy. Sync
   * always pulls full history; this only gates labeling. `null` = the rolling default window (the
   * last few months); a number is a user-pinned date. Changing it re-runs labeling backfill so
   * newly-in-range mail picks up labels.
   */
  labelSince: number | null
  /**
   * AI label names shown as badges on inbox list rows. `null` = show every AI label (the default);
   * an array restricts the list to just those names (an empty array hides AI labels from rows
   * entirely). The detail pane and sidebar are unaffected — this is purely the list-row badges.
   */
  listLabels: string[] | null
  /** Per-role provider+model routing (renderer-safe; NO keys). */
  aiRouting: Record<AiModelRole, AiRoute>
  /** User-editable system prompt for the Writer role. `null` = use DEFAULT_WRITER_PROMPT. */
  writerPrompt: string | null
}

/**
 * The patch accepted by 'settings:set'. Every field is optional (partial update). The handler
 * zod-validates this at the IPC boundary, persists via ConfigStore.update, then applies side effects
 * (AI reconfigure when ai/ollama fields change; quiet-hours/notifications read live by the heartbeat).
 * Returns the refreshed SettingsView.
 */
export type SettingsPatch = Partial<Omit<SettingsView, 'aiRouting'>> & {
  aiRouting?: Partial<Record<AiModelRole, AiRoute>>
}
