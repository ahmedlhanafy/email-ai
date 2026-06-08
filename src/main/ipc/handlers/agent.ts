import type { AppContainer } from '../../core/service-container'
import { createStreamingRuns } from '../streaming-run'

/**
 * Agent IPC: the Companion email-agent run loop (shares the runId + AbortController streaming lifecycle
 * from createStreamingRuns — see streaming-run.ts).
 *
 *  - 'agent:run'     -> returns { runId } synchronously; the agent's narration, tool calls,
 *                       observations, proposals, action results, drafts, and the terminal
 *                       final/error/unavailable all stream as 'agent:event' { runId, event }.
 *  - 'agent:approve' -> resolve a suspended mutating-action proposal with the renderer's verdict +
 *                       the result summary it reports after executing the action via its own stores.
 *  - 'agent:cancel'  -> abort the in-flight backend request AND decline any pending approvals so the
 *                       suspended run unwinds instead of hanging.
 *
 * PROPOSE+CONFIRM: mutating/outward tools are never executed in main — the agent emits a 'proposal'
 * and suspends; the renderer runs the action through its existing triage/compose stores and reports
 * the outcome via 'agent:approve'. This keeps a single source of triage truth.
 */
export function registerAgentHandlers(c: AppContainer): void {
  const runs = createStreamingRuns(c.logger)

  c.registry.handle('agent:run', ({ goal, accountIds, threadId, sessionId }) =>
    runs.start(
      'agent:run',
      (runId, signal) =>
        c.agent.run(
          runId,
          { goal, accountIds, threadId, ...(sessionId ? { sessionId } : {}) },
          (event) => {
            c.bus.emit('agent:event', { runId, event })
            // When the run is bound to a persisted session, also append the streamed event to that
            // session's transcript and notify listeners. A persistence fault must NEVER break the live
            // stream, so swallow + log and carry on.
            if (sessionId) {
              try {
                c.repos.tx(() => c.repos.sessions.appendEvent(sessionId, event))
                c.bus.emit('sessions:updated', { id: sessionId })
              } catch (e) {
                c.logger.error('sessions.appendEvent failed', e)
              }
            }
          },
          signal
        ),
      // run() is internally resilient (never throws on unavailability/cancel and emits its own terminal
      // event); a non-aborted producer fault still needs a terminal event so the run settles cleanly.
      (runId, aborted) => {
        if (!aborted) {
          c.bus.emit('agent:event', {
            runId,
            event: { type: 'error', message: 'The agent run failed unexpectedly.' }
          })
        }
      }
    )
  )

  c.registry.handle('agent:approve', ({ runId, actionId, approved, resultSummary }) => {
    c.agent.resolveApproval(runId, actionId, approved, resultSummary)
    return { ok: true as const }
  })

  // Answer a pending clarifying question (ask_user): resumes the SAME suspended run with the reply.
  c.registry.handle('agent:answer', ({ runId, askId, text }) => {
    c.agent.resolveAnswer(runId, askId, text)
    return { ok: true as const }
  })

  // Cancel an in-flight run: abort the backend request and decline any approvals it's suspended on.
  // Idempotent + safe for unknown/stale runIds (no-op).
  c.registry.handle('agent:cancel', ({ runId }) => {
    runs.cancel(runId)
    c.agent.cancelRun(runId)
    return { ok: true as const }
  })
}
