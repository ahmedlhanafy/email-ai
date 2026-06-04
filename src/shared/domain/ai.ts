export type EmbedBackend = 'transformers' | 'hash'

/** Which chat backend is active. 'ollama' is the on-device default; the others are opt-in cloud BYOK. */
export type ChatProvider = 'ollama' | 'anthropic' | 'openai'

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
}
