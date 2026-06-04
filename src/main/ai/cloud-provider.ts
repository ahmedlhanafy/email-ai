import { requestSignal, type ChatBackend, type ChatChunk, type ChatMessage, type ChatOptions, type ChatProvider } from './types'
import type { Logger } from '../core/logger'

/**
 * Cloud chat backend for Anthropic (Messages API) and OpenAI (Chat Completions), via direct HTTPS
 * fetch — no SDK deps. CHAT-ONLY by privacy decision: embeddings never leave the device, so this
 * backend has no embed() and OnDeviceAI keeps owning embeddings.
 *
 * Anthropic: a single cacheable system block carries ChatOptions.cacheableContext with
 * cache_control: ephemeral (prompt caching), plus a behavioral system instruction. OpenAI: streams
 * with stream:true and folds the context into a system message.
 *
 * JSON/jsonSchema is honored by INSTRUCTING the model (Anthropic has no response_format; OpenAI uses
 * json_object). Consumers still zod-validate and salvage on drift, exactly like the Ollama path.
 */
export class CloudProvider implements ChatBackend {
  constructor(
    private provider: 'anthropic' | 'openai',
    /** Resolved lazily from SecretStore by AIService; passed in already-decrypted, never re-exposed. */
    private apiKey: string,
    private model: string,
    private log: Logger
  ) {}

  get kind(): ChatProvider {
    return this.provider
  }

  /** Both providers support native tool-calling; we don't use it yet but report it for capabilities. */
  get supportsTools(): boolean {
    return true
  }

  /**
   * A cheap reachability/auth probe. We avoid spending tokens: a HEAD-like request isn't offered, so
   * we just confirm a key is present and the host resolves with a tiny request guarded by a short
   * timeout. A 401/403 means the key is bad -> treat as unavailable so AIService falls back.
   */
  async available(): Promise<boolean> {
    if (!this.apiKey) return false
    try {
      if (this.provider === 'anthropic') {
        const res = await fetch('https://api.anthropic.com/v1/models', {
          headers: { 'x-api-key': this.apiKey, 'anthropic-version': '2024-06-01' },
          signal: AbortSignal.timeout(4000)
        })
        return res.ok
      }
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(4000)
      })
      return res.ok
    } catch {
      return false
    }
  }

  async chat(messages: ChatMessage[], opts?: ChatOptions): Promise<string> {
    let out = ''
    for await (const c of this.chatStream(messages, opts)) out += c.delta
    return out
  }

  chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    return this.provider === 'anthropic'
      ? this.anthropicStream(messages, opts)
      : this.openaiStream(messages, opts)
  }

  // ---- Anthropic Messages API (SSE + prompt caching) ----

  private async *anthropicStream(
    messages: ChatMessage[],
    opts?: ChatOptions
  ): AsyncIterable<ChatChunk> {
    // Anthropic takes system separately and only user/assistant turns in `messages`.
    const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content)
    const turns = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

    const instruction = [systemParts.join('\n\n'), this.jsonInstruction(opts)]
      .filter(Boolean)
      .join('\n\n')

    // System is an array of blocks so the large retrieved-context block can be marked cacheable.
    // ORDER MATTERS: the cacheable context block must come FIRST and be stable across calls — the
    // cache prefix is matched from the start of the system array. The instruction varies per call,
    // so it goes second with NO cache_control (putting it first would invalidate the cache prefix
    // every time and guarantee 0% cache reuse).
    const system: Array<Record<string, unknown>> = []
    if (opts?.cacheableContext) {
      system.push({
        type: 'text',
        text: opts.cacheableContext,
        cache_control: { type: 'ephemeral' }
      })
    }
    if (instruction) system.push({ type: 'text', text: instruction })

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2024-06-01'
      },
      body: JSON.stringify({
        model: opts?.modelOverride ?? this.model,
        max_tokens: opts?.maxTokens ?? 1024,
        temperature: opts?.temperature ?? 0,
        stream: true,
        ...(system.length > 0 ? { system } : {}),
        messages: turns.length > 0 ? turns : [{ role: 'user', content: '' }]
      }),
      signal: requestSignal(opts)
    })
    if (!res.ok || !res.body) {
      const detail = res.body ? await res.text().catch(() => '') : ''
      throw new Error(`Anthropic chat failed: ${res.status} ${res.statusText} ${detail}`.trim())
    }

    for await (const data of sseEvents(res.body)) {
      let evt: AnthropicEvent
      try {
        evt = JSON.parse(data) as AnthropicEvent
      } catch {
        continue
      }
      if (evt.type === 'message_start' && evt.message?.usage) {
        // Surface prompt-cache effectiveness: a non-zero cache_read means the cacheable context
        // block (placed first) was reused; cache_creation is the one-time cost of writing it.
        const u = evt.message.usage
        this.log.debug(
          `anthropic usage: cache_read=${u.cache_read_input_tokens ?? 0} ` +
            `cache_creation=${u.cache_creation_input_tokens ?? 0} input=${u.input_tokens ?? 0}`
        )
      } else if (
        evt.type === 'content_block_delta' &&
        evt.delta?.type === 'text_delta' &&
        evt.delta.text
      ) {
        yield { delta: evt.delta.text, done: false }
      } else if (evt.type === 'message_stop') {
        yield { delta: '', done: true }
        return
      } else if (evt.type === 'error') {
        throw new Error(`Anthropic stream error: ${evt.error?.message ?? 'unknown'}`)
      }
    }
    yield { delta: '', done: true }
  }

  // ---- OpenAI Chat Completions (SSE) ----

  private async *openaiStream(
    messages: ChatMessage[],
    opts?: ChatOptions
  ): AsyncIterable<ChatChunk> {
    const msgs: ChatMessage[] = []
    const instruction = this.jsonInstruction(opts)
    if (opts?.cacheableContext || instruction) {
      const sysIdx = messages.findIndex((m) => m.role === 'system')
      const baseSys = sysIdx === -1 ? '' : messages[sysIdx].content
      const sys = [baseSys, opts?.cacheableContext ? `Reference context:\n${opts.cacheableContext}` : '', instruction]
        .filter(Boolean)
        .join('\n\n')
      msgs.push({ role: 'system', content: sys })
      for (const m of messages) if (m.role !== 'system') msgs.push(m)
    } else {
      msgs.push(...messages)
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: opts?.modelOverride ?? this.model,
        temperature: opts?.temperature ?? 0,
        max_tokens: opts?.maxTokens ?? 1024,
        stream: true,
        ...(opts?.json || opts?.jsonSchema ? { response_format: { type: 'json_object' } } : {}),
        messages: msgs
      }),
      signal: requestSignal(opts)
    })
    if (!res.ok || !res.body) {
      const detail = res.body ? await res.text().catch(() => '') : ''
      throw new Error(`OpenAI chat failed: ${res.status} ${res.statusText} ${detail}`.trim())
    }

    for await (const data of sseEvents(res.body)) {
      if (data === '[DONE]') {
        yield { delta: '', done: true }
        return
      }
      let evt: OpenAIChunk
      try {
        evt = JSON.parse(data) as OpenAIChunk
      } catch {
        continue
      }
      const delta = evt.choices?.[0]?.delta?.content ?? ''
      if (delta) yield { delta, done: false }
      if (evt.choices?.[0]?.finish_reason) {
        yield { delta: '', done: true }
        return
      }
    }
    yield { delta: '', done: true }
  }

  /** Cloud providers have no native JSON-schema enforcement here; instruct the model instead. */
  private jsonInstruction(opts?: ChatOptions): string {
    if (opts?.jsonSchema) {
      return (
        'Respond with ONLY a single JSON object (no prose, no markdown fences) that conforms to this ' +
        `JSON Schema:\n${JSON.stringify(opts.jsonSchema)}`
      )
    }
    if (opts?.json) {
      return 'Respond with ONLY a single valid JSON object. No prose, no markdown fences.'
    }
    return ''
  }
}

// ---- SSE line framing shared by both providers ----

/**
 * Parse a fetch ReadableStream of Server-Sent Events into the raw `data:` payloads. Yields each
 * data string (the JSON between `data: ` and the blank-line event boundary).
 */
async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).replace(/\r$/, '')
      buf = buf.slice(nl + 1)
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
}

interface AnthropicEvent {
  type: string
  delta?: { type?: string; text?: string }
  error?: { message?: string }
  message?: {
    usage?: {
      input_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
  }
}

interface OpenAIChunk {
  choices?: Array<{ delta?: { content?: string }; finish_reason?: string | null }>
}
