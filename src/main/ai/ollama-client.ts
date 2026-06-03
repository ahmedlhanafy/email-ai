import { requestSignal, type ChatBackend, type ChatChunk, type ChatMessage, type ChatOptions } from './types'
import type { Logger } from '../core/logger'

interface OllamaChatResponse {
  message?: { content?: string }
}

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

/** Minimal Ollama HTTP client for on-device chat/labeling. */
export class OllamaClient implements ChatBackend {
  /** Resolved to an actually-installed tag by available(); falls back to the configured name. */
  private resolvedModel: string | null = null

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
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(this.body(messages, opts, false)),
      signal: requestSignal(opts)
    })
    if (!res.ok) throw new Error(`Ollama chat failed: ${res.status} ${res.statusText}`)
    const data = (await res.json()) as OllamaChatResponse
    return data.message?.content ?? ''
  }

  /**
   * Stream a chat completion. Ollama emits newline-delimited JSON objects, each with a partial
   * message.content; the terminal object has done:true. We re-emit them as ChatChunk deltas.
   */
  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(this.body(messages, opts, true)),
      signal: requestSignal(opts)
    })
    if (!res.ok || !res.body) throw new Error(`Ollama chat failed: ${res.status} ${res.statusText}`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let nl: number
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        const obj = JSON.parse(line) as OllamaChatResponse & { done?: boolean }
        const delta = obj.message?.content ?? ''
        if (delta) yield { delta, done: false }
        if (obj.done) {
          yield { delta: '', done: true }
          return
        }
      }
    }
    yield { delta: '', done: true }
  }

  private body(messages: ChatMessage[], opts: ChatOptions | undefined, stream: boolean): unknown {
    return {
      model: this.resolvedModel ?? this.model,
      messages: withContext(messages, opts),
      stream,
      // Ollama supports a JSON Schema object directly as `format` (newer builds) or 'json'.
      format: opts?.jsonSchema ?? (opts?.json ? 'json' : undefined),
      options: {
        temperature: opts?.temperature ?? 0.2,
        num_predict: opts?.maxTokens ?? 512
      }
    }
  }
}
