import type { ChatMessage, ChatOptions } from './types'
import type { Logger } from '../core/logger'

interface OllamaChatResponse {
  message?: { content?: string }
}

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string }>
}

/** Minimal Ollama HTTP client for on-device chat/labeling. */
export class OllamaClient {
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
      body: JSON.stringify({
        model: this.resolvedModel ?? this.model,
        messages,
        stream: false,
        format: opts?.json ? 'json' : undefined,
        options: {
          temperature: opts?.temperature ?? 0.2,
          num_predict: opts?.maxTokens ?? 512
        }
      }),
      signal: AbortSignal.timeout(120_000)
    })
    if (!res.ok) throw new Error(`Ollama chat failed: ${res.status} ${res.statusText}`)
    const data = (await res.json()) as OllamaChatResponse
    return data.message?.content ?? ''
  }
}
