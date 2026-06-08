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

/** A tool the model may call during a chatWithToolsStream run (native provider tool-use). */
export interface ChatTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** A single native tool call emitted by the model: provider id + name + parsed JSON input. */
export interface ToolCall {
  id: string
  name: string
  input: Record<string, unknown>
}

/** The result of executing a ToolCall, fed back into the next turn of the tool loop. */
export interface ToolResultMsg {
  toolCallId: string
  content: string
  isError?: boolean
}

/**
 * Messages for the tool loop. Supports assistant turns that carry native tool_use calls and tool
 * turns that carry the results of executing them (mapped to provider-specific shapes by the backend).
 */
export type ToolChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; results: ToolResultMsg[] }

/**
 * One chunk of a native tool-use stream: incremental assistant text, a fully-assembled tool call, or
 * the terminal marker carrying the stop reason ('tool_use' means the agent loop should run the tools
 * and continue; 'end' means the assistant finished its turn).
 */
export type ToolStreamChunk =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; call: ToolCall }
  | { type: 'done'; stopReason: 'end' | 'tool_use' }

export class NoToolSupportError extends Error {
  constructor() {
    super('Active chat backend does not support tool use (cloud key required).')
    this.name = 'NoToolSupportError'
  }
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
   * Override the configured chat model for THIS call only. Honored by cloud backends ONLY
   * (e.g. route classification to Haiku, NL-ask to Sonnet); ignored on the Ollama path, which
   * always uses the single locally-installed model. The configured default is used when unset.
   */
  modelOverride?: string
  /**
   * A large retrieved-context block (e.g. mailbox excerpts) eligible for provider prompt-caching.
   * Cloud providers place it in a cacheable system block; on-device backends fold it into the system
   * message. Keep stable across calls to maximize cache hits.
   */
  cacheableContext?: string
  /**
   * Caller-supplied cancellation. When it aborts, the in-flight HTTP request to the chat backend is
   * torn down and the stream ends (the fetch rejects with an AbortError, which streaming consumers
   * swallow). Composed with the per-request timeout, so whichever fires first wins. Used by the IPC
   * ask/draftReply handlers to stop wasting tokens once the renderer abandons a run.
   */
  signal?: AbortSignal
  /** Route this call to a specific role's configured backend (config.aiRouting[role]). Defaults to 'agent'. */
  role?: import('@shared/domain/ai').AiModelRole
  /** Dev-only inspector tag identifying the app feature that triggered this call. Defaults to 'other'. */
  feature?: import('@shared/ipc/contract').LlmFeature
  /**
   * Dev-only telemetry sink. Injected by OnDeviceAI per-call; backends invoke it AFTER the stream
   * completes (or errors) with a sanitized record. Undefined in prod ⇒ no capture, no overhead.
   * NEVER pass the apiKey or the raw ChatOptions through here.
   */
  telemetry?: import('./telemetry').TelemetrySink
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

  /**
   * Native tool-use streaming for an agent loop: yields assistant text deltas + fully-assembled tool
   * calls, ending with a done chunk whose stopReason tells the caller whether to run the tools and
   * continue ('tool_use') or stop ('end'). Throws NoToolSupportError when the active backend can't do
   * native tool use (Ollama); throws NoChatBackendError when no chat backend is reachable.
   */
  chatWithToolsStream(
    messages: ToolChatMessage[],
    tools: ChatTool[],
    opts?: ChatOptions
  ): AsyncIterable<ToolStreamChunk>

  /** Cheap capability probe (cached). */
  capabilities(): AICapabilities

  /**
   * List the models currently installed in the on-device Ollama daemon, freshly probed each call.
   * Returns an empty list when Ollama is unreachable. The renderer's per-role model picker reads this
   * so the user can pick any installed tag without typing it.
   */
  listOllamaModels(): Promise<import('@shared/domain/ai').OllamaModelInfo[]>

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

  /**
   * Release owned background resources on app quit (e.g. the embedding utility process). Optional:
   * not every implementation owns a worker. Called from main's before-quit teardown.
   */
  dispose?(): void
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
  /**
   * Native tool-use streaming. Present only on backends that support native provider tool-calling
   * (the cloud providers); absent on Ollama. OnDeviceAI checks for it and throws NoToolSupportError
   * when the resolved backend lacks it.
   */
  chatWithToolsStream?(
    messages: ToolChatMessage[],
    tools: ChatTool[],
    opts?: ChatOptions
  ): AsyncIterable<ToolStreamChunk>
}

/**
 * Build the AbortSignal for a chat HTTP request: the per-request timeout (`timeoutMs`) composed with
 * the caller's optional cancellation signal, so whichever fires first tears the request down. Used by
 * every chat backend's fetch so server-side cancellation works (the renderer abandoning a run aborts
 * the in-flight request instead of letting it run to completion and waste tokens).
 */
export function requestSignal(opts: ChatOptions | undefined, timeoutMs = 120_000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return opts?.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
}

/** True when an error is a fetch/stream AbortError (caller-cancelled run), so consumers skip fallback. */
export function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError'
}

export class NoChatBackendError extends Error {
  constructor() {
    super('No on-device chat backend available (Ollama not reachable). Falling back to heuristics.')
    this.name = 'NoChatBackendError'
  }
}
