import {
  requestSignal,
  type ChatBackend,
  type ChatChunk,
  type ChatMessage,
  type ChatOptions,
  type ChatTool,
  type ToolChatMessage,
  type ToolStreamChunk
} from './types'
import { buildTelemetryReport, resolveUsage } from './telemetry'
import type { Logger } from '../core/logger'
import { createAnthropic, type AnthropicProvider } from '@ai-sdk/anthropic'
import { createOpenAI, type OpenAIProvider } from '@ai-sdk/openai'
import {
  jsonSchema,
  stepCountIs,
  streamText,
  tool,
  type JSONValue,
  type LanguageModel,
  type ModelMessage,
  type ProviderMetadata,
  type ToolSet
} from 'ai'

/**
 * Cloud chat backend for Anthropic and OpenAI, via the Vercel AI SDK (`ai` + `@ai-sdk/anthropic` /
 * `@ai-sdk/openai`). CHAT-ONLY by privacy decision: embeddings never leave the device, so this
 * backend has no embed() and OnDeviceAI keeps owning embeddings.
 *
 * Anthropic prompt caching has two breakpoints. (1) Plain chat (buildPlainMessages): a single
 * cacheable system block carries ChatOptions.cacheableContext with cacheControl: ephemeral (default
 * 5-min), placed FIRST + stable so the cache prefix is reused; the per-call behavioral instruction +
 * jsonInstruction come AFTER and are NOT cached. (2) Agent tool-loop (buildToolMessages): the static
 * system+tools prefix is cached with a 1h ephemeral breakpoint on the first system block (the agent's
 * system prompt), which also covers the preceding tool definitions — reused across all loop steps and
 * resumed session turns, which are minutes-to-idle-gaps apart. OpenAI: the context is folded into a
 * system message and the reasoning-model tuning (max output tokens / reasoning effort / no
 * temperature) is mapped onto providerOptions.openai.
 *
 * JSON/jsonSchema is honored by INSTRUCTING the model (no provider response_format here; consumers
 * still zod-validate and salvage on drift, exactly like the Ollama path).
 *
 * available() still uses raw fetch reachability probes (GET /v1/models) — they spend no tokens and
 * the 401/403 detection must stay so AIService can fall back.
 */
export class CloudProvider implements ChatBackend {
  /** Lazily-built AI SDK provider factory (createAnthropic/createOpenAI), bound to this.apiKey. */
  private sdkProvider: AnthropicProvider | OpenAIProvider | null = null

  constructor(
    private provider: 'anthropic' | 'openai',
    /** Resolved lazily from SecretStore by AIService; passed in already-decrypted, never re-exposed. */
    private apiKey: string,
    private model: string,
    private log: Logger
  ) {}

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

  async *chatStream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<ChatChunk> {
    const startedAt = Date.now()
    const modelId = opts?.modelOverride ?? this.model
    const model = this.languageModel(modelId)
    let text = ''

    const result = streamText({
      model,
      messages: this.buildPlainMessages(messages, opts),
      abortSignal: requestSignal(opts),
      ...this.tuning(modelId, opts, false)
    })

    try {
      for await (const delta of result.textStream) {
        if (delta) {
          text += delta
          yield { delta, done: false }
        }
      }
      // Surface Anthropic prompt-cache effectiveness once the stream completes: a non-zero cache_read
      // means the cacheable context block (placed first) was reused; cache_creation is the one-time
      // cost of writing it. Mirrors the debug log the old raw-fetch path emitted on message_start.
      if (this.provider === 'anthropic') await this.logAnthropicUsage(result.providerMetadata)
      await this.emitTelemetry(opts, 'chatStream', startedAt, messages, text, result, null)
      yield { delta: '', done: true }
    } catch (err) {
      await this.emitTelemetry(opts, 'chatStream', startedAt, messages, text, result, err)
      throw err
    }
  }

  /**
   * Native tool-use streaming for the agent loop. Translates ToolChatMessage[] (which may carry
   * assistant tool_use turns + tool_result turns) into AI SDK ModelMessages, streams the response,
   * and yields text deltas + fully-assembled tool calls, ending with a done chunk whose stopReason
   * tells the caller whether to run tools and continue ('tool_use') or stop ('end').
   *
   * The agent loop EXECUTES the tools itself, so the tools here have NO execute() and the stream is
   * capped to a single step — the model emits its tool calls and we stop, never auto-running them.
   */
  async *chatWithToolsStream(
    messages: ToolChatMessage[],
    tools: ChatTool[],
    opts?: ChatOptions
  ): AsyncIterable<ToolStreamChunk> {
    const startedAt = Date.now()
    const modelId = opts?.modelOverride ?? this.model
    const model = this.languageModel(modelId)

    const result = streamText({
      model,
      messages: this.buildToolMessages(messages, opts),
      tools: this.buildTools(tools),
      // Don't auto-run tools: no execute() is attached and a single step means streamText emits the
      // tool calls and finishes (finishReason 'tool-calls') instead of looping. The agent runs them.
      stopWhen: stepCountIs(1),
      abortSignal: requestSignal(opts),
      ...this.tuning(modelId, opts, true)
    })

    let sawToolCall = false
    let text = ''
    for await (const part of result.fullStream) {
      if (part.type === 'text-delta') {
        if (part.text) {
          text += part.text
          yield { type: 'text', delta: part.text }
        }
      } else if (part.type === 'tool-call') {
        // part.input is already a parsed object (the SDK assembles the streamed JSON for us); the id
        // field is toolCallId and the name field is toolName.
        sawToolCall = true
        yield {
          type: 'tool_call',
          call: {
            id: part.toolCallId,
            name: part.toolName,
            input: (part.input ?? {}) as Record<string, unknown>
          }
        }
      } else if (part.type === 'finish') {
        // 'tool-calls' => the model wants the loop to run tools and continue; anything else is 'end'.
        const stopReason =
          part.finishReason === 'tool-calls' || sawToolCall ? 'tool_use' : 'end'
        if (this.provider === 'anthropic') await this.logAnthropicUsage(result.providerMetadata)
        await this.emitTelemetry(opts, 'chatWithToolsStream', startedAt, messages, text, result, null)
        yield { type: 'done', stopReason }
        return
      } else if (part.type === 'error') {
        const e = part.error instanceof Error ? part.error : new Error(this.streamErrorText(part.error))
        await this.emitTelemetry(opts, 'chatWithToolsStream', startedAt, messages, text, result, e)
        throw e
      }
    }
    await this.emitTelemetry(opts, 'chatWithToolsStream', startedAt, messages, text, result, null)
    yield { type: 'done', stopReason: sawToolCall ? 'tool_use' : 'end' }
  }

  /**
   * Best-effort human message from a fullStream 'error' part, which may be an Error, a string, or a
   * provider error OBJECT ({message} / {error:{message}} / {data:{error:{message}}} / {responseBody}).
   * Avoids the "[object Object]" you get from String(obj) — so the agent surfaces the real cause
   * (e.g. "You exceeded your current quota") instead of an opaque box.
   */
  private streamErrorText(e: unknown): string {
    if (e instanceof Error) return e.message
    if (typeof e === 'string') return e
    if (e && typeof e === 'object') {
      const o = e as Record<string, unknown>
      const nested = o.error as Record<string, unknown> | undefined
      const data = o.data as { error?: { message?: unknown } } | undefined
      const msg = o.message ?? nested?.message ?? data?.error?.message ?? o.responseBody
      if (typeof msg === 'string' && msg.trim()) return msg
      try {
        return JSON.stringify(e)
      } catch {
        /* fall through to generic */
      }
    }
    return 'The model provider returned an error.'
  }

  // ---- AI SDK provider + model resolution ----

  private languageModel(modelId: string): LanguageModel {
    if (!this.sdkProvider) {
      this.sdkProvider =
        this.provider === 'anthropic'
          ? createAnthropic({ apiKey: this.apiKey })
          : createOpenAI({ apiKey: this.apiKey })
    }
    return this.sdkProvider(modelId)
  }

  // ---- Message building ----

  /**
   * Plain chat messages -> AI SDK ModelMessages, with the cacheableContext + jsonInstruction folded
   * in. Anthropic gets a system block array (cacheable context FIRST + ephemeral cacheControl, the
   * per-call instruction SECOND with no cacheControl — the cache prefix is matched from the start, so
   * the stable block must precede the volatile one). OpenAI folds the context into the system string.
   */
  private buildPlainMessages(messages: ChatMessage[], opts?: ChatOptions): ModelMessage[] {
    const out: ModelMessage[] = []
    const instruction = this.jsonInstruction(opts)

    if (this.provider === 'anthropic') {
      const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content)
      const behavioral = [systemParts.join('\n\n'), instruction].filter(Boolean).join('\n\n')

      if (opts?.cacheableContext) {
        // Cacheable context as its own system message, FIRST + stable, marked ephemeral.
        out.push({
          role: 'system',
          content: opts.cacheableContext,
          providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } }
        })
      }
      // Per-call behavioral instruction SECOND, NOT cached (varies per call).
      if (behavioral) out.push({ role: 'system', content: behavioral })

      for (const m of messages) {
        if (m.role !== 'system') out.push({ role: m.role, content: m.content })
      }
      return out
    }

    // OpenAI: fold the context into a single leading system message, like the old path did.
    if (opts?.cacheableContext || instruction) {
      const sysIdx = messages.findIndex((m) => m.role === 'system')
      const baseSys = sysIdx === -1 ? '' : messages[sysIdx].content
      const sys = [
        baseSys,
        opts?.cacheableContext ? `Reference context:\n${opts.cacheableContext}` : '',
        instruction
      ]
        .filter(Boolean)
        .join('\n\n')
      out.push({ role: 'system', content: sys })
      for (const m of messages) if (m.role !== 'system') out.push({ role: m.role, content: m.content })
    } else {
      for (const m of messages) out.push({ role: m.role, content: m.content })
    }
    return out
  }

  /**
   * Tool-loop messages -> AI SDK ModelMessages. assistant turns carry text + tool-call parts; tool
   * turns become tool messages of tool-result parts; system/user pass through. The cacheableContext
   * is prepended as an ephemeral-cached system block (Anthropic), same approach as buildPlainMessages.
   *
   * Static-prefix caching (Anthropic): the agent re-sends a ~3.3-3.8K-token static prefix (its system
   * prompt + the 12 tool defs) on every loop step (up to maxSteps/turn) and on every resumed session
   * turn. The SDK renders the request as tools -> system -> messages, so a single ephemeral breakpoint
   * on the FIRST system block caches the tool definitions AND that system prompt as one prefix, reused
   * across all loop steps and session turns. We place that breakpoint with ttl:'1h' (FIX 3) because
   * interactive agent turns are minutes apart and sessions resume after long idle gaps — the default
   * 5-min ephemeral window would expire between turns. When cacheableContext is supplied it already
   * carries its own (default 5-min) breakpoint as the first system block; absent that, we attach the
   * 1h breakpoint to the agent's static system prompt (messages[0]) instead. Exactly ONE static
   * breakpoint either way; later system messages are never marked. buildToolMessages is private and
   * only called from chatWithToolsStream (the agent tool-path), so this scoping is safe.
   */
  private buildToolMessages(messages: ToolChatMessage[], opts?: ChatOptions): ModelMessage[] {
    const out: ModelMessage[] = []

    if (this.provider === 'anthropic' && opts?.cacheableContext) {
      out.push({
        role: 'system',
        content: opts.cacheableContext,
        providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } }
      })
    } else if (this.provider === 'openai' && opts?.cacheableContext) {
      out.push({ role: 'system', content: `Reference context:\n${opts.cacheableContext}` })
    }

    // For Anthropic, when no cacheableContext provided its own leading breakpoint, the static
    // system+tools prefix still needs caching: mark the FIRST system block from `messages` (the
    // agent's static system prompt) with a 1h ephemeral breakpoint. Only the first one.
    const cacheStaticPrefix = this.provider === 'anthropic' && !opts?.cacheableContext
    let staticBreakpointPlaced = false

    for (const m of messages) {
      if (m.role === 'system') {
        if (cacheStaticPrefix && !staticBreakpointPlaced) {
          staticBreakpointPlaced = true
          out.push({
            role: 'system',
            content: m.content,
            providerOptions: { anthropic: { cacheControl: { type: 'ephemeral', ttl: '1h' } } }
          })
        } else {
          out.push({ role: 'system', content: m.content })
        }
      } else if (m.role === 'user') {
        out.push({ role: 'user', content: m.content })
      } else if (m.role === 'assistant') {
        const content: Array<
          | { type: 'text'; text: string }
          | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
        > = []
        if (m.content) content.push({ type: 'text', text: m.content })
        for (const tc of m.toolCalls ?? []) {
          content.push({ type: 'tool-call', toolCallId: tc.id, toolName: tc.name, input: tc.input })
        }
        out.push({ role: 'assistant', content })
      } else if (m.role === 'tool') {
        out.push({
          role: 'tool',
          content: m.results.map((r) => ({
            type: 'tool-result' as const,
            toolCallId: r.toolCallId,
            toolName: '',
            output: r.isError
              ? { type: 'error-text' as const, value: r.content }
              : { type: 'text' as const, value: r.content }
          }))
        })
      }
    }
    return out
  }

  /** ChatTool[] -> AI SDK ToolSet. inputSchema is the raw JSON Schema; no execute() (agent runs them). */
  private buildTools(tools: ChatTool[]): ToolSet {
    const set: ToolSet = {}
    for (const t of tools) {
      set[t.name] = tool({
        description: t.description,
        inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0])
      })
    }
    return set
  }

  // ---- Tuning ----

  /**
   * Map our ChatOptions onto streamText's token/temperature/reasoning options + providerOptions.
   *
   * OpenAI GPT-5 / o-series are reasoning models: `maxOutputTokens` is shared by the (invisible)
   * reasoning tokens AND the visible output, so a small budget gets eaten by reasoning and the answer
   * is truncated (e.g. our JSON brief never closes -> parse fails). Give a generous floor so the
   * output isn't starved. These models also reject a custom temperature, so it's OMITTED. A low
   * reasoning_effort lowers latency/cost for plain calls, but OpenAI rejects it ALONGSIDE function
   * tools on gpt-5 in /v1/chat/completions, so it's only set when there are no tools.
   *
   * Other models: standard maxOutputTokens + temperature.
   */
  private tuning(
    model: string,
    opts: ChatOptions | undefined,
    withTools: boolean
  ): {
    maxOutputTokens: number
    temperature?: number
    providerOptions?: Record<string, Record<string, JSONValue>>
  } {
    if (this.provider === 'openai') {
      const reasoning = /^(o\d|gpt-5)/i.test(model)
      if (reasoning) {
        return {
          maxOutputTokens: Math.max(opts?.maxTokens ?? 1024, 8192),
          // OMIT temperature for reasoning models.
          ...(withTools
            ? {}
            : { providerOptions: { openai: { reasoningEffort: 'low' } } })
        }
      }
      return {
        maxOutputTokens: opts?.maxTokens ?? 1024,
        temperature: opts?.temperature ?? 0
      }
    }
    // Anthropic.
    return {
      maxOutputTokens: opts?.maxTokens ?? 1024,
      temperature: opts?.temperature ?? 0
    }
  }

  /**
   * Dev-only: build + emit a sanitized telemetry record after a completed/failed stream. No-op unless
   * a sink was injected (prod has none). NEVER includes the API key: the record is built from the
   * request messages (role + content via serializeRequestMessages), token usage, finish reason, cache
   * tokens, and the accumulated response text — never from the transport object or ChatOptions.
   */
  private async emitTelemetry(
    opts: ChatOptions | undefined,
    method: 'chatStream' | 'chatWithToolsStream',
    startedAt: number,
    requestMessages: ChatMessage[] | ToolChatMessage[],
    responseText: string,
    result: {
      usage?: PromiseLike<{ inputTokens?: number; outputTokens?: number } | undefined>
      finishReason?: PromiseLike<string | undefined>
      providerMetadata?: PromiseLike<ProviderMetadata | undefined>
    },
    error: unknown
  ): Promise<void> {
    const sink = opts?.telemetry
    if (!sink) return
    const usage = await resolveUsage(result)
    sink(
      buildTelemetryReport({
        startedAt,
        provider: this.provider,
        model: opts?.modelOverride ?? this.model,
        feature: opts?.feature ?? 'other',
        method,
        requestMessages,
        responseText,
        usage,
        error
      })
    )
  }

  /**
   * Log Anthropic cache effectiveness from the result's providerMetadata once the stream finishes.
   *
   * @ai-sdk/anthropic v3's streaming metadata.anthropic only exposes `cacheCreationInputTokens`
   * camelCase at the top level — `cacheReadInputTokens` is NOT surfaced there (it lives only inside
   * `iterations[]` on compaction). The reliable cache-read count is the raw provider `usage` object
   * the SDK passes through verbatim, where it's snake_case `cache_read_input_tokens` (and
   * `cache_creation_input_tokens`). So read cache_read from usage.cache_read_input_tokens, and prefer
   * whichever cache_creation field is populated. ProviderMetadata is loosely typed (Record-ish), so we
   * narrow defensively and never throw.
   */
  private async logAnthropicUsage(
    metadataPromise: PromiseLike<ProviderMetadata | undefined> | undefined
  ): Promise<void> {
    try {
      const metadata = metadataPromise ? await metadataPromise : undefined
      const anth = metadata?.anthropic as
        | {
            cacheReadInputTokens?: number
            cacheCreationInputTokens?: number
            usage?: { cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
          }
        | undefined
      if (!anth) return
      const cacheRead = anth.usage?.cache_read_input_tokens ?? anth.cacheReadInputTokens ?? 0
      const cacheCreation =
        anth.cacheCreationInputTokens ?? anth.usage?.cache_creation_input_tokens ?? 0
      this.log.debug(`anthropic usage: cache_read=${cacheRead} cache_creation=${cacheCreation}`)
    } catch {
      // never let usage logging break a completed stream
    }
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
