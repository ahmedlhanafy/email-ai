import type { ProviderMetadata } from 'ai'
import type { LlmCallRecord } from '@shared/ipc/contract'
import type { ChatMessage, ToolChatMessage } from './types'

/**
 * Dev-only LLM telemetry plumbing. A chat backend (CloudProvider/OllamaClient) reports a sanitized
 * record after each call completes or errors; the host's LlmTelemetryService stamps the id and keeps
 * a ring buffer. The sink is injected per-call via ChatOptions.telemetry and is `undefined` in
 * packaged/prod builds, so no capture path exists outside dev.
 *
 * SECRET-SAFETY: a report is built only from request messages (role + content), token usage, finish
 * reason, and the accumulated response text. The provider apiKey lives only as a private field on the
 * backend and is NEVER copied into a report.
 */

/** What a backend reports after a call. The service stamps `id`; everything else comes from the backend. */
export type TelemetryReport = Omit<LlmCallRecord, 'id'>

/** Dev-only sink handed to backends per call. Never receives keys. */
export type TelemetrySink = (report: TelemetryReport) => void

/**
 * Serialize request messages for the inspector: role + content only (the `tool` variant carries
 * `results` instead of `content`; assistant turns may carry tool calls). Never touches ChatOptions,
 * auth, or the provider's transport object, so a key can't appear here.
 */
export function serializeRequestMessages(
  messages: ReadonlyArray<ChatMessage | ToolChatMessage>
): string {
  return JSON.stringify(
    messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', results: m.results }
      if (m.role === 'assistant' && 'toolCalls' in m && m.toolCalls?.length) {
        return { role: 'assistant', content: m.content, toolCalls: m.toolCalls }
      }
      return { role: m.role, content: m.content }
    })
  )
}

/** The promise-bag a streamText/streamObject result exposes that telemetry reads after the stream. */
export interface StreamUsageResult {
  usage?: PromiseLike<{ inputTokens?: number; outputTokens?: number } | undefined>
  finishReason?: PromiseLike<string | undefined>
  providerMetadata?: PromiseLike<ProviderMetadata | undefined>
}

/** Resolved token usage + finish reason + Anthropic cache tokens (all best-effort, null when absent). */
export interface ResolvedUsage {
  tokensIn: number | null
  tokensOut: number | null
  cacheReadTokens: number | null
  cacheCreationTokens: number | null
  finishReason: string | null
}

/**
 * Await the usage/finishReason/cache promises off a finished stream. Never throws: telemetry must
 * never break a stream that already delivered its text. Cache tokens are Anthropic-only (null otherwise).
 */
export async function resolveUsage(result: StreamUsageResult): Promise<ResolvedUsage> {
  const out: ResolvedUsage = {
    tokensIn: null,
    tokensOut: null,
    cacheReadTokens: null,
    cacheCreationTokens: null,
    finishReason: null
  }
  try {
    const usage = result.usage ? await result.usage : undefined
    out.tokensIn = usage?.inputTokens ?? null
    out.tokensOut = usage?.outputTokens ?? null
    out.finishReason = result.finishReason ? ((await result.finishReason) ?? null) : null
    const meta = result.providerMetadata ? await result.providerMetadata : undefined
    const anth = meta?.anthropic as
      | { cacheReadInputTokens?: number; cacheCreationInputTokens?: number }
      | undefined
    out.cacheReadTokens = anth?.cacheReadInputTokens ?? null
    out.cacheCreationTokens = anth?.cacheCreationInputTokens ?? null
  } catch {
    // never let telemetry resolution break a finished stream
  }
  return out
}

/**
 * Assemble a sanitized TelemetryReport from already-resolved usage. SECRET-SAFE: built only from
 * request messages (role + content), token usage, finish reason, and response text — never auth.
 */
export function buildTelemetryReport(args: {
  startedAt: number
  provider: LlmCallRecord['provider']
  model: string
  feature: LlmCallRecord['feature']
  method: LlmCallRecord['method']
  requestMessages: ReadonlyArray<ChatMessage | ToolChatMessage>
  responseText: string
  usage: ResolvedUsage
  error: unknown
}): TelemetryReport {
  return {
    startedAt: args.startedAt,
    durationMs: Date.now() - args.startedAt,
    provider: args.provider,
    model: args.model,
    feature: args.feature,
    method: args.method,
    tokensIn: args.usage.tokensIn,
    tokensOut: args.usage.tokensOut,
    cacheReadTokens: args.usage.cacheReadTokens,
    cacheCreationTokens: args.usage.cacheCreationTokens,
    finishReason: args.usage.finishReason,
    requestMessages: serializeRequestMessages(args.requestMessages),
    responseText: args.responseText,
    error: args.error instanceof Error ? args.error.message : args.error ? String(args.error) : null
  }
}
