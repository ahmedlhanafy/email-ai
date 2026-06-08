import { requestSignal, type ChatBackend, type ChatChunk, type ChatMessage, type ChatOptions } from './types'
import { buildTelemetryReport, resolveUsage } from './telemetry'
import type { Logger } from '../core/logger'
import type { OllamaModelInfo } from '@shared/domain/ai'
import { OLLAMA_FALLBACK_MODEL } from '../core/config'
import { createOllama, type OllamaProvider } from 'ollama-ai-provider-v2'
import { streamText, type JSONValue, type ModelMessage } from 'ai'

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string; size?: number }>
}

/**
 * Fold ChatOptions.cacheableContext (a large retrieved-context block) into the message list: prepend
 * it to the first system message, or add a fresh leading system message. On-device has no prompt
 * cache, so this is purely about getting the context in front of the model.
 */
function withContext(messages: ChatMessage[], opts?: ChatOptions): ChatMessage[] {
  if (!opts?.cacheableContext) return messages
  const block = `Reference context:\n${opts.cacheableContext}`
  const firstSys = messages.findIndex((m) => m.role === 'system')
  if (firstSys === -1) return [{ role: 'system', content: block }, ...messages]
  return messages.map((m, i) =>
    i === firstSys ? { ...m, content: `${block}\n\n${m.content}` } : m
  )
}

/**
 * Minimal Ollama chat client for on-device chat/labeling, via the Vercel AI SDK
 * (ollama-ai-provider-v2). The model is per-call now (each role picks its own), so the client only
 * carries the base URL + a cached list of installed model tags it learned from /api/tags.
 */
export class OllamaClient implements ChatBackend {
  /** Set of installed model tags (e.g. 'llama3.2:3b') refreshed by available()/listModels(). */
  private installed = new Set<string>()
  /** Most recent listModels() probe so callers can read installed without re-fetching. */
  private cached: OllamaModelInfo[] = []
  /** Lazily-built AI SDK ollama provider bound to this.baseUrl. */
  private sdkProvider: OllamaProvider | null = null

  constructor(
    private baseUrl: string,
    private log: Logger
  ) {}

  /** Quick reachability probe + refresh of the installed-models cache. */
  async available(): Promise<boolean> {
    const list = await this.fetchTags()
    if (list === null) return false
    this.cached = list
    this.installed = new Set(list.map((m) => m.name))
    return true
  }

  /** Returns true iff Ollama is reachable AND has `model` installed (exact-tag match). */
  async hasModel(model: string | null): Promise<boolean> {
    if (this.installed.size === 0) {
      const ok = await this.available()
      if (!ok) return false
    }
    if (!model) return this.installed.size > 0
    return this.installed.has(model)
  }

  /** Best-effort default Ollama model when a role doesn't pin one: first installed tag, else fallback. */
  defaultModel(): string {
    return this.cached[0]?.name ?? OLLAMA_FALLBACK_MODEL
  }

  /** Currently-known installed models (from the last available()/listModels probe). */
  installedModels(): OllamaModelInfo[] {
    return this.cached
  }

  /** Probe /api/tags and return the installed model list (or null on transport/HTTP failure). */
  async listModels(): Promise<OllamaModelInfo[]> {
    const list = await this.fetchTags()
    if (list === null) return []
    this.cached = list
    this.installed = new Set(list.map((m) => m.name))
    return list
  }

  private async fetchTags(): Promise<OllamaModelInfo[] | null> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) })
      if (!res.ok) return null
      const data = (await res.json()) as OllamaTagsResponse
      return (data.models ?? [])
        .map((m): OllamaModelInfo => {
          const name = m.name ?? m.model ?? ''
          return typeof m.size === 'number' ? { name, size: m.size } : { name }
        })
        .filter((m) => m.name.length > 0)
    } catch {
      return null
    }
  }

  async chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
    let out = ''
    for await (const c of this.chatStream(messages, opts)) out += c.delta
    return out
  }

  /**
   * Stream a chat completion via streamText against the ollama provider. We re-emit text deltas as
   * ChatChunks, ending with a terminal done chunk. The model is opts.modelOverride or the first
   * installed tag (fallback to a sensible 3B default if nothing is installed yet).
   */
  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const startedAt = Date.now()
    const model = opts?.modelOverride ?? this.defaultModel()
    let text = ''
    const result = streamText({
      model: this.languageModel(model),
      messages: this.toModelMessages(withContext(messages, opts)),
      abortSignal: requestSignal(opts),
      temperature: opts?.temperature ?? 0,
      maxOutputTokens: opts?.maxTokens ?? 512,
      ...this.formatOption(opts)
    })

    try {
      for await (const delta of result.textStream) {
        if (delta) {
          text += delta
          yield { delta, done: false }
        }
      }
      await this.emitTelemetry(opts, startedAt, model, messages, text, result, null)
      yield { delta: '', done: true }
    } catch (err) {
      await this.emitTelemetry(opts, startedAt, model, messages, text, result, err)
      throw err
    }
  }

  /**
   * Dev-only: emit a sanitized telemetry record after an on-device call. No-op unless a sink was
   * injected. provider is always 'ollama'; cache tokens are always null (no prompt cache); token
   * counts are best-effort (the provider may not report usage). Never includes secrets — Ollama is
   * keyless anyway, and the record is built from messages (role + content) + usage + text.
   */
  private async emitTelemetry(
    opts: ChatOptions | undefined,
    startedAt: number,
    model: string,
    requestMessages: ChatMessage[],
    responseText: string,
    result: {
      usage?: PromiseLike<{ inputTokens?: number; outputTokens?: number } | undefined>
      finishReason?: PromiseLike<string | undefined>
    },
    error: unknown
  ): Promise<void> {
    const sink = opts?.telemetry
    if (!sink) return
    const usage = await resolveUsage(result)
    sink(
      buildTelemetryReport({
        startedAt,
        provider: 'ollama',
        model,
        feature: opts?.feature ?? 'other',
        method: 'chatStream',
        requestMessages,
        responseText,
        usage,
        error
      })
    )
  }

  private languageModel(modelId: string): ReturnType<OllamaProvider> {
    if (!this.sdkProvider) {
      this.sdkProvider = createOllama({ baseURL: `${this.baseUrl}/api` })
    }
    return this.sdkProvider(modelId)
  }

  private toModelMessages(messages: ChatMessage[]): ModelMessage[] {
    return messages.map((m) => ({ role: m.role, content: m.content }))
  }

  /**
   * Map our json/jsonSchema hint onto Ollama's native `format`: a JSON Schema object directly (newer
   * builds) or the 'json' string. Passed through providerOptions.ollama.format.
   */
  private formatOption(
    opts?: ChatOptions
  ): { providerOptions: { ollama: { format: JSONValue } } } | Record<string, never> {
    const format: JSONValue | undefined = opts?.jsonSchema
      ? (opts.jsonSchema as JSONValue)
      : opts?.json
        ? 'json'
        : undefined
    if (format === undefined) return {}
    return { providerOptions: { ollama: { format } } }
  }
}
