import type { AICapabilities } from '@shared/domain/ai'
import type { AppConfig } from '../core/config'
import type { SecretStore } from '../core/secret-store'

export type { AICapabilities, EmbedBackend, ChatProvider } from '@shared/domain/ai'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/**
 * One chunk of a streamed chat completion. `delta` is the incremental text; `done` marks the final
 * chunk (delta is '' on the terminal chunk). Backends that can't stream emit a single done chunk.
 */
export interface ChatChunk {
  delta: string
  done: boolean
}

export interface ChatOptions {
  /** hint the model to emit JSON (consumers MUST still validate — local models drift) */
  json?: boolean
  /**
   * A JSON Schema the output should conform to. Used to instruct the model (cloud + Ollama honor it
   * best-effort); consumers MUST still zod-validate and salvage on drift.
   */
  jsonSchema?: Record<string, unknown>
  temperature?: number
  maxTokens?: number
  /**
   * A large retrieved-context block (e.g. mailbox excerpts) eligible for provider prompt-caching.
   * Cloud providers place it in a cacheable system block; on-device backends fold it into the system
   * message. Keep stable across calls to maximize cache hits.
   */
  cacheableContext?: string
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

  /**
   * Streaming chat completion. Yields incremental deltas, ending with a done chunk. Throws
   * NoChatBackendError when no chat backend is reachable.
   */
  chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk>

  /** Cheap capability probe (cached). */
  capabilities(): AICapabilities

  /** Live check whether a chat backend (e.g. Ollama) is reachable right now. */
  refreshChatAvailability(): Promise<boolean>

  /**
   * Re-read chat provider/model + cloud key from the latest config/secrets and rebuild the chat
   * backend IN PLACE (the AIService instance identity is preserved, so every consumer that holds a
   * reference keeps working). Embeddings are untouched. Returns the live availability after a probe.
   * Called by the settings handlers after a BYOK key or provider change so changes apply without a
   * restart.
   */
  reconfigure(cfg: AppConfig, secrets: SecretStore): Promise<boolean>
}

/**
 * Provider-agnostic chat backend (no embeddings). OnDeviceAI owns one of these and delegates chat()/
 * chatStream() to it. Ollama and the cloud providers all implement this.
 */
export interface ChatBackend {
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string>
  chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk>
  /** True iff the backend is reachable + configured right now (resolves model where applicable). */
  available(): Promise<boolean>
}

export class NoChatBackendError extends Error {
  constructor() {
    super('No on-device chat backend available (Ollama not reachable). Falling back to heuristics.')
    this.name = 'NoChatBackendError'
  }
}
