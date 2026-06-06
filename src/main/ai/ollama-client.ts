import { requestSignal, type ChatBackend, type ChatChunk, type ChatMessage, type ChatOptions } from './types'
import type { Logger } from '../core/logger'
import { createOllama, type OllamaProvider } from 'ollama-ai-provider-v2'
import { streamText, type JSONValue, type ModelMessage } from 'ai'

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string }>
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

/** Minimal Ollama chat client for on-device chat/labeling, via the Vercel AI SDK (ollama-ai-provider-v2). */
export class OllamaClient implements ChatBackend {
  /** Resolved to an actually-installed tag by available(); falls back to the configured name. */
  private resolvedModel: string | null = null
  /** Lazily-built AI SDK ollama provider bound to this.baseUrl. */
  private sdkProvider: OllamaProvider | null = null

  constructor(
    private baseUrl: string,
    private model: string,
    private log: Logger
  ) {}

  /**
   * True only if Ollama is reachable AND a matching model is pulled (else features degrade).
   * Resolves the configured model to an actually-installed tag (e.g. :3b -> :latest) so chat()
   * never 404s on a tag mismatch.
   */
  async available(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) })
      if (!res.ok) return false
      const data = (await res.json()) as OllamaTagsResponse
      const models = (data.models ?? []).map((m) => m.name ?? '').filter(Boolean)
      const base = this.model.split(':')[0]
      const exact = models.find((n) => n === this.model)
      const family = models.find((n) => n.split(':')[0] === base)
      const pick = exact ?? family ?? null
      this.resolvedModel = pick
      return pick !== null
    } catch {
      return false
    }
  }

  async chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
    let out = ''
    for await (const c of this.chatStream(messages, opts)) out += c.delta
    return out
  }

  /**
   * Stream a chat completion via streamText against the ollama provider. We re-emit text deltas as
   * ChatChunks, ending with a terminal done chunk.
   */
  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const result = streamText({
      model: this.languageModel(),
      messages: this.toModelMessages(withContext(messages, opts)),
      abortSignal: requestSignal(opts),
      temperature: opts?.temperature ?? 0,
      maxOutputTokens: opts?.maxTokens ?? 512,
      ...this.formatOption(opts)
    })

    for await (const delta of result.textStream) {
      if (delta) yield { delta, done: false }
    }
    yield { delta: '', done: true }
  }

  private languageModel(): ReturnType<OllamaProvider> {
    if (!this.sdkProvider) {
      this.sdkProvider = createOllama({ baseURL: `${this.baseUrl}/api` })
    }
    return this.sdkProvider(this.resolvedModel ?? this.model)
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
