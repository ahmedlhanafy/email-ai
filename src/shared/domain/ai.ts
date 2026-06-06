export type EmbedBackend = 'transformers' | 'hash'

/** Which chat backend is active. 'ollama' is the on-device default; the others are opt-in cloud BYOK. */
export type ChatProvider = 'ollama' | 'anthropic' | 'openai'

/** The independently-routable AI features. Each maps to its own provider+model in config.aiRouting. */
export type AiFeature = 'labeling' | 'brief' | 'agent' | 'ask' | 'reply'
export const AI_FEATURES: AiFeature[] = ['labeling', 'brief', 'agent', 'ask', 'reply']
/** A feature's chosen backend. model=null means "use the provider's default model" (ollamaModel for
 *  'ollama'; a built-in cloud default otherwise). */
export interface AiRoute { provider: ChatProvider; model: string | null }
/** Live status of one feature's resolved backend (for the renderer to gate/label per feature). */
export interface AiFeatureStatus { provider: ChatProvider; model: string | null; available: boolean; supportsTools: boolean }

/** One selectable chat model in the Settings dropdowns. provider is implied by the model choice. */
export interface ModelOption {
  id: string
  label: string
  provider: 'anthropic' | 'openai'
}

/** Anthropic catalog (canonical dateless API ids, verified June 2026). */
export const ANTHROPIC_MODELS: ModelOption[] = [
  { id: 'claude-opus-4-8', label: 'Claude Opus 4.8 — most capable', provider: 'anthropic' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 — balanced (recommended)', provider: 'anthropic' },
  { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 — fast & low-cost', provider: 'anthropic' },
  { id: 'claude-opus-4-7', label: 'Claude Opus 4.7 — previous', provider: 'anthropic' },
  { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5 — previous', provider: 'anthropic' }
]

/** OpenAI catalog (verified June 2026). */
export const OPENAI_MODELS: ModelOption[] = [
  { id: 'gpt-5.5', label: 'GPT-5.5 — frontier', provider: 'openai' },
  { id: 'gpt-5.5-pro', label: 'GPT-5.5 Pro — highest accuracy', provider: 'openai' },
  { id: 'gpt-5.4', label: 'GPT-5.4 — affordable frontier (recommended)', provider: 'openai' },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini — fast & cheap', provider: 'openai' },
  { id: 'gpt-5.4-nano', label: 'GPT-5.4 nano — lowest latency', provider: 'openai' }
]

/** All cloud models, plus a helper to resolve the provider for a model id. */
export const CLOUD_MODELS: Record<'anthropic' | 'openai', ModelOption[]> = {
  anthropic: ANTHROPIC_MODELS,
  openai: OPENAI_MODELS
}

/** Infer the cloud provider for a known model id (returns null for unknown/custom ids). */
export function providerForModel(id: string): 'anthropic' | 'openai' | null {
  if (ANTHROPIC_MODELS.some((m) => m.id === id)) return 'anthropic'
  if (OPENAI_MODELS.some((m) => m.id === id)) return 'openai'
  return null
}

export interface AICapabilities {
  embedModel: string
  embedDim: number
  embedBackend: EmbedBackend
  chatModel: string | null
  /**
   * Token context window of the active chat model. Consumers use it to size char/token budgets
   * for context they pack into prompts (e.g. downscale retrieved-context length on small on-device
   * models). Defaults conservatively when the model is unknown.
   */
  contextWindow: number
  chatAvailable: boolean
  /** Which backend chat() currently resolves to (after fallback). */
  chatProvider: ChatProvider
  /** Streaming chat is supported by the active backend. */
  supportsStreaming: boolean
  /** Native tool-calling is supported by the active backend. */
  supportsTools: boolean
  /**
   * Per cloud-provider "an API key is stored" flag (write-only BYOK status). The key value itself is
   * NEVER returned — only whether one is configured, so the renderer can show "key set ✓".
   */
  hasKey: { anthropic: boolean; openai: boolean }
  /** Per-feature resolved backend status. Renderer gates each feature (e.g. agent needs supportsTools). */
  features: Record<AiFeature, AiFeatureStatus>
}
