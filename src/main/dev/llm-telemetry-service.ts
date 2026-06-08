import type { LlmCallRecord, LlmCallSnapshot } from '@shared/ipc/contract'
import type { TelemetryReport } from '../ai/telemetry'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'

/** Newest-first ring-buffer cap for the dev inspector. */
const LLM_CALL_CAP = 50
/** Coalesce/throttle window for 'dev:llmCall' emits (at most ~4×/sec). */
const EMIT_THROTTLE_MS = 250

/**
 * Dev-only: collects sanitized LLM-call records reported by the chat backends (via the telemetry sink
 * injected into OnDeviceAI) and pushes a throttled 'dev:llmCall' snapshot to the renderer. Constructed
 * only in unpackaged/dev builds. Records NEVER contain API keys — the backends strip everything but
 * request messages (role + content), usage, finish reason, and response text before reporting.
 *
 * Unlike DevStatusService this taps no bus events; it is fed directly through `record` (handed to the
 * AI service as its sink), so there's no start() — just a ring buffer + a throttled emit.
 */
export class LlmTelemetryService {
  private calls: LlmCallRecord[] = []
  private seq = 0
  private emitTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private bus: EventBus,
    private log: Logger
  ) {}

  /** The sink handed to OnDeviceAI; backends call it after each call completes/errors. */
  record = (report: TelemetryReport): void => {
    const rec: LlmCallRecord = { id: `llm-${++this.seq}`, ...report }
    this.calls.unshift(rec)
    if (this.calls.length > LLM_CALL_CAP) this.calls.length = LLM_CALL_CAP
    this.scheduleEmit()
  }

  /** Current ring buffer, newest-first (defensive copy). Answers 'dev:getLlmCalls'. */
  snapshot(): LlmCallSnapshot {
    return { calls: this.calls.map((c) => ({ ...c })) }
  }

  /** Clear the pending emit timer + buffer on quit. */
  dispose(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
    this.calls = []
  }

  /** Throttle/coalesce emits to at most once per EMIT_THROTTLE_MS via a single pending timer. */
  private scheduleEmit(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.bus.emit('dev:llmCall', this.snapshot())
    }, EMIT_THROTTLE_MS)
  }
}
