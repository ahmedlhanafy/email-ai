import type { AppContainer } from '../../core/service-container'
import { SECRET_KEYS } from '../../ai/ai-service'
import { createStreamingRuns } from '../streaming-run'

/**
 * AI IPC: capability status + the streaming surfaces. Every streaming handler uses the shared
 * runId/AbortController lifecycle from createStreamingRuns (see streaming-run.ts for the shape):
 *
 *  - 'ask:queryStream' -> 'ask:chunk' { runId, delta } ... 'ask:done' { runId, citations, usedLLM, noEvidence }
 *  - 'ai:draftReply'   -> 'ai:chunk'  { runId, delta } ... 'ai:done'  { runId, text }
 *  - 'ai:autoDraftReply' -> 'autoreply:chunk' { runId, delta } ... 'autoreply:done' { runId, text }
 *  - 'ai:composeAssist'  -> 'ai:chunk' { runId, delta } ... 'ai:done' { runId, text }
 *
 * 'ai:cancel' { runId } aborts the in-flight backend request so it stops consuming tokens; the aborted
 * producer still emits its terminal done event so the renderer's run settles cleanly.
 */
export function registerAiHandlers(c: AppContainer): void {
  const runs = createStreamingRuns(c.logger)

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

  c.registry.handle('ask:queryStream', ({ question, accountIds }) =>
    runs.start(
      'ask:queryStream',
      async (runId, signal) => {
        const result = await c.nlQuery.askStream(
          question,
          (delta) => c.bus.emit('ask:chunk', { runId, delta }),
          accountIds,
          signal
        )
        c.bus.emit('ask:done', {
          runId,
          citations: result.citations,
          usedLLM: result.usedLLM,
          noEvidence: result.noEvidence
        })
      },
      // askStream is internally resilient (never throws on a missing backend or cancel), but a producer
      // fault must still terminate the run. A cancelled run terminates quietly (no error toast text).
      (runId, aborted) => {
        if (!aborted) {
          c.bus.emit('ask:chunk', { runId, delta: 'Sorry, something went wrong answering that.' })
        }
        c.bus.emit('ask:done', { runId, citations: [], usedLLM: false, noEvidence: true })
      }
    )
  )

  c.registry.handle('ai:draftReply', ({ threadId, instruction }) =>
    runs.start(
      'ai:draftReply',
      async (runId, signal) => {
        const result = await c.smartReply.draftReplyStream(
          threadId,
          (delta) => c.bus.emit('ai:chunk', { runId, delta }),
          instruction,
          signal
        )
        c.bus.emit('ai:done', { runId, text: result.text })
      },
      (runId) => c.bus.emit('ai:done', { runId, text: '' })
    )
  )

  // Inline auto-draft gate: decide whether the thread's latest message awaits a written reply. Cheap,
  // non-streaming — code-gates on inbound-ness, then a tiny Ollama JSON classify with heuristic fallback.
  c.registry.handle('ai:replyNeeded', async ({ threadId }) => c.replyNeed.classify(threadId))

  // Inline auto-draft: mirror ai:draftReply but stream on the dedicated 'autoreply:*' channels, prefer a
  // frontier cloud model, and fold the per-account signature into the system prompt so the model ends
  // with that exact block (no mechanical concat). The signature is resolved from the latest message's
  // account via the repos; an unknown account or null signature simply omits the signature instruction.
  c.registry.handle('ai:autoDraftReply', ({ threadId }) =>
    runs.start(
      'ai:autoDraftReply',
      async (runId, signal) => {
        const messages = c.repos.messages.listByThread(threadId)
        const last = messages[messages.length - 1]
        const account = last ? c.repos.accounts.get(last.accountId) : null
        const signature = account?.signature ?? undefined
        const result = await c.smartReply.draftReplyStream(
          threadId,
          (delta) => c.bus.emit('autoreply:chunk', { runId, delta }),
          undefined,
          signal,
          { signature: signature || undefined }
        )
        c.bus.emit('autoreply:done', { runId, text: result.text })
      },
      (runId) => c.bus.emit('autoreply:done', { runId, text: '' })
    )
  )

  // Compose assist (generate/improve/shorten/formal/friendly/grammar): same streaming wiring as
  // ai:draftReply — return {runId}, stream 'ai:chunk' deltas, terminate with 'ai:done' {runId,text}.
  c.registry.handle('ai:composeAssist', ({ kind, instruction, subject, bodyText, to }) =>
    runs.start(
      'ai:composeAssist',
      async (runId, signal) => {
        const result = await c.composeAssist.draftStream(
          { kind, instruction, subject, bodyText, to },
          (delta) => c.bus.emit('ai:chunk', { runId, delta }),
          signal
        )
        c.bus.emit('ai:done', { runId, text: result.text })
      },
      (runId) => c.bus.emit('ai:done', { runId, text: '' })
    )
  )

  // Cancel an in-flight ask/draft run by runId: aborts the backend HTTP request so it stops consuming
  // tokens. Idempotent + safe for unknown/stale runIds (no-op). The aborted producer emits its own
  // terminal done event, so we don't synthesize one here.
  c.registry.handle('ai:cancel', ({ runId }) => {
    runs.cancel(runId)
    return { ok: true }
  })
}
