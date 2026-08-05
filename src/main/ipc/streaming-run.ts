// src/main/ipc/streaming-run.ts — the shared lifecycle behind every AI streaming IPC channel.
//
// STREAMING SHAPE (ask/draft/autoDraft/composeAssist/agent run all share it): the invoke returns
// `{ runId }` synchronously, then the body streams as event-channel deltas keyed by runId, terminated
// by a single done/terminal event. We start the async producer WITHOUT awaiting it (so the invoke
// resolves immediately) and route every delta + the terminal event through the EventBus to all
// renderer windows. The renderer keys on its latest-started runId and ignores stale ones.
//
// SERVER-SIDE CANCELLATION: while a run is in flight we hold an AbortController for its runId. The
// renderer cancels by runId to abort the in-flight backend HTTP request so we stop wasting tokens
// instead of merely discarding events client-side.
import { randomUUID } from 'crypto'
import type { Logger } from '../core/logger'

export interface StreamingRuns {
  /**
   * Start a streaming run: mint a runId, register an AbortController, and kick off `produce` WITHOUT
   * awaiting it (so the IPC invoke resolves with the runId immediately); the run is always
   * de-registered in `finally`. `produce` does the streaming + emits the terminal/done event itself
   * (keeping each EventBus channel's payload types precise at the call site). `onError` emits the
   * terminal event for a failed run — `aborted` is true when the failure was a caller cancel, so the
   * call site can suppress error chatter and defer to a producer that emits its own terminal event.
   */
  start(
    label: string,
    produce: (runId: string, signal: AbortSignal) => Promise<void>,
    onError: (runId: string, aborted: boolean) => void
  ): { runId: string }
  /** Abort an in-flight run by id (idempotent; no-op for unknown/stale ids). Returns whether it existed. */
  cancel(runId: string): boolean
}

/** Create an isolated registry of streaming runs (one per IPC handler module). */
export function createStreamingRuns(logger: Logger): StreamingRuns {
  // Active streaming runs by runId -> their AbortController. Cleared in the producer's finally.
  const runs = new Map<string, AbortController>()
  return {
    start(label, produce, onError) {
      const runId = randomUUID()
      const ctrl = new AbortController()
      runs.set(runId, ctrl)
      void (async () => {
        // Let the IPC handler return `{ runId }` before a fast producer (especially a deterministic
        // fallback) can emit its first chunk. Otherwise the renderer has no current run ID yet and
        // correctly rejects that early chunk as stale.
        await new Promise<void>((resolve) => setImmediate(resolve))
        try {
          await produce(runId, ctrl.signal)
        } catch (e) {
          if (!ctrl.signal.aborted) logger.error(`${label} failed`, e)
          onError(runId, ctrl.signal.aborted)
        } finally {
          runs.delete(runId)
        }
      })()
      return { runId }
    },
    cancel(runId) {
      const ctrl = runs.get(runId)
      ctrl?.abort()
      return ctrl !== undefined
    }
  }
}
