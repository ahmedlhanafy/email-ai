import type { AICapabilities } from '@shared/domain/ai'

export type { AICapabilities, EmbedBackend } from '@shared/domain/ai'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  /** hint the model to emit JSON (consumers MUST still validate — local models drift) */
  json?: boolean
  temperature?: number
  maxTokens?: number
}

/**
 * Provider-agnostic AI surface. On-device (transformers.js embeddings + Ollama chat) is the default
 * implementation; a cloud BYOK provider can implement the same interface to drop in.
 */
export interface AIService {
  /** Returns one embedding vector per input text. Dimension === capabilities().embedDim. */
  embed(texts: string[]): Promise<Float32Array[]>

  /** Single-shot chat completion. Throws NoChatBackendError when no chat backend is reachable. */
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string>

  /** Cheap capability probe (cached). */
  capabilities(): AICapabilities

  /** Live check whether a chat backend (e.g. Ollama) is reachable right now. */
  refreshChatAvailability(): Promise<boolean>
}

export class NoChatBackendError extends Error {
  constructor() {
    super('No on-device chat backend available (Ollama not reachable). Falling back to heuristics.')
    this.name = 'NoChatBackendError'
  }
}
