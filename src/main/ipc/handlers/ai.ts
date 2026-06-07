import { randomUUID } from 'crypto'
import type { AppContainer } from '../../core/service-container'
import { SECRET_KEYS } from '../../ai/ai-service'

/**
 * AI IPC: capability status + the two streaming surfaces (runId pattern).
 *
 * STREAMING SHAPE (shared by both): the invoke returns `{ runId }` synchronously, then the body
 * streams as event-channel deltas keyed by runId, terminated by a single done event. We start the
 * async producer WITHOUT awaiting it (so the invoke resolves immediately) and route every delta +
 * the terminal event through the EventBus to all renderer windows. The renderer keys on its
 * latest-started runId and ignores stale ones.
 *
 *  - 'ask:queryStream' -> 'ask:chunk' { runId, delta } ... 'ask:done' { runId, citations, usedLLM, noEvidence }
 *  - 'ai:draftReply'   -> 'ai:chunk'  { runId, delta } ... 'ai:done'  { runId, text }
 *
 * SERVER-SIDE CANCELLATION: while a run is in flight we hold an AbortController for its runId. The
 * renderer calls 'ai:cancel' { runId } (when it starts a new ask/draft, or the user dismisses) to
 * abort the in-flight backend HTTP request so we stop wasting tokens instead of merely discarding
 * the events client-side. An aborted run still emits its terminal done event (carrying whatever
 * partial result streamed) so the renderer's run settles cleanly.
 */
export function registerAiHandlers(c: AppContainer): void {
  // Active streaming runs by runId -> their AbortController. Cleared in the producer's finally.
  const runs = new Map<string, AbortController>()
  c.registry.handle('ai:status', async () => {
    await c.ai.refreshChatAvailability()
    return c.ai.capabilities()
  })

  // BYOK: write (or clear) a cloud key. WRITE-ONLY — the key value is never returned; only the
  // refreshed capabilities (incl. the hasKey booleans) flow back so the UI can settle.
  c.registry.handle('ai:setKey', async ({ provider, key }) => {
    const secretKey = SECRET_KEYS[provider]
    if (key.trim().length === 0) c.secrets.delete(secretKey)
    else c.secrets.set(secretKey, key.trim())
    await c.ai.reconfigure(c.config.get(), c.secrets)
    return c.ai.capabilities()
  })

  // Renderer's per-role model picker: list installed Ollama tags so the user can pick one without
  // typing. Re-probes /api/tags each call (cheap); returns an empty list when Ollama is unreachable.
  c.registry.handle('ai:listOllamaModels', async () => {
    const models = await c.ai.listOllamaModels()
    return { models }
  })

  c.registry.handle('ask:queryStream', ({ question, accountIds }) => {
    const runId = randomUUID()
    const ctrl = new AbortController()
    runs.set(runId, ctrl)
    void (async () => {
      try {
        const result = await c.nlQuery.askStream(
          question,
          (delta) => c.bus.emit('ask:chunk', { runId, delta }),
          accountIds,
          ctrl.signal
        )
        c.bus.emit('ask:done', {
          runId,
          citations: result.citations,
          usedLLM: result.usedLLM,
          noEvidence: result.noEvidence
        })
      } catch (e) {
        // askStream is internally resilient (it never throws on a missing backend or a cancel), but
        // guard anyway so a producer fault still terminates the run cleanly instead of hanging the
        // renderer. A cancelled run terminates quietly (no error toast text).
        if (!ctrl.signal.aborted) {
          c.logger.error('ask:queryStream failed', e)
          c.bus.emit('ask:chunk', { runId, delta: 'Sorry, something went wrong answering that.' })
        }
        c.bus.emit('ask:done', { runId, citations: [], usedLLM: false, noEvidence: true })
      } finally {
        runs.delete(runId)
      }
    })()
    return { runId }
  })

  c.registry.handle('ai:draftReply', ({ threadId, instruction }) => {
    const runId = randomUUID()
    const ctrl = new AbortController()
    runs.set(runId, ctrl)
    void (async () => {
      try {
        const result = await c.smartReply.draftReplyStream(
          threadId,
          (delta) => c.bus.emit('ai:chunk', { runId, delta }),
          instruction,
          ctrl.signal
        )
        c.bus.emit('ai:done', { runId, text: result.text })
      } catch (e) {
        if (!ctrl.signal.aborted) c.logger.error('ai:draftReply failed', e)
        c.bus.emit('ai:done', { runId, text: '' })
      } finally {
        runs.delete(runId)
      }
    })()
    return { runId }
  })

  // Inline auto-draft gate: decide whether the thread's latest message awaits a written reply. Cheap,
  // non-streaming — code-gates on inbound-ness, then a tiny Ollama JSON classify with heuristic fallback.
  c.registry.handle('ai:replyNeeded', async ({ threadId }) => c.replyNeed.classify(threadId))

  // Inline auto-draft: mirror ai:draftReply but stream on the dedicated 'autoreply:*' channels, prefer a
  // frontier cloud model, and fold the per-account signature into the system prompt so the model ends
  // with that exact block (no mechanical concat). The signature is resolved from the latest message's
  // account via the repos; an unknown account or null signature simply omits the signature instruction.
  c.registry.handle('ai:autoDraftReply', ({ threadId }) => {
    const runId = randomUUID()
    const ctrl = new AbortController()
    runs.set(runId, ctrl)
    void (async () => {
      try {
        const messages = c.repos.messages.listByThread(threadId)
        const last = messages[messages.length - 1]
        const account = last ? c.repos.accounts.get(last.accountId) : null
        const signature = account?.signature ?? undefined
        const result = await c.smartReply.draftReplyStream(
          threadId,
          (delta) => c.bus.emit('autoreply:chunk', { runId, delta }),
          undefined,
          ctrl.signal,
          { signature: signature || undefined }
        )
        c.bus.emit('autoreply:done', { runId, text: result.text })
      } catch (e) {
        if (!ctrl.signal.aborted) c.logger.error('ai:autoDraftReply failed', e)
        c.bus.emit('autoreply:done', { runId, text: '' })
      } finally {
        runs.delete(runId)
      }
    })()
    return { runId }
  })

  // Compose assist (generate/improve/shorten/formal/friendly/grammar): same streaming wiring as
  // ai:draftReply — return {runId}, stream 'ai:chunk' deltas, terminate with 'ai:done' {runId,text}.
  c.registry.handle('ai:composeAssist', ({ kind, instruction, subject, bodyText, to }) => {
    const runId = randomUUID()
    const ctrl = new AbortController()
    runs.set(runId, ctrl)
    void (async () => {
      try {
        const result = await c.composeAssist.draftStream(
          { kind, instruction, subject, bodyText, to },
          (delta) => c.bus.emit('ai:chunk', { runId, delta }),
          ctrl.signal
        )
        c.bus.emit('ai:done', { runId, text: result.text })
      } catch (e) {
        if (!ctrl.signal.aborted) c.logger.error('ai:composeAssist failed', e)
        c.bus.emit('ai:done', { runId, text: '' })
      } finally {
        runs.delete(runId)
      }
    })()
    return { runId }
  })

  // Cancel an in-flight ask/draft run by runId: aborts the backend HTTP request so it stops consuming
  // tokens. Idempotent + safe for unknown/stale runIds (no-op). The aborted producer emits its own
  // terminal done event, so we don't synthesize one here.
  c.registry.handle('ai:cancel', ({ runId }) => {
    runs.get(runId)?.abort()
    return { ok: true }
  })
}
