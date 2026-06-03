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
 * latest-started runId and ignores stale ones; we never need a server-side cancel because a stale
 * run's events are simply discarded by the renderer.
 *
 *  - 'ask:queryStream' -> 'ask:chunk' { runId, delta } ... 'ask:done' { runId, citations, usedLLM, noEvidence }
 *  - 'ai:draftReply'   -> 'ai:chunk'  { runId, delta } ... 'ai:done'  { runId, text }
 */
export function registerAiHandlers(c: AppContainer): void {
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

  // BYOK: switch the active chat provider (+ model for cloud), persist to config, rebuild the chat
  // backend in place, re-probe, and return the refreshed capabilities.
  c.registry.handle('ai:setProvider', async ({ provider, model }) => {
    c.config.update({
      chatProvider: provider,
      ...(model !== undefined && model.trim().length > 0 ? { chatModel: model.trim() } : {})
    })
    await c.ai.reconfigure(c.config.get(), c.secrets)
    return c.ai.capabilities()
  })

  c.registry.handle('ask:queryStream', ({ question, accountIds }) => {
    const runId = randomUUID()
    void (async () => {
      try {
        const result = await c.nlQuery.askStream(
          question,
          (delta) => c.bus.emit('ask:chunk', { runId, delta }),
          accountIds
        )
        c.bus.emit('ask:done', {
          runId,
          citations: result.citations,
          usedLLM: result.usedLLM,
          noEvidence: result.noEvidence
        })
      } catch (e) {
        // askStream is internally resilient (it never throws on a missing backend), but guard anyway
        // so a producer fault still terminates the run cleanly instead of hanging the renderer.
        c.logger.error('ask:queryStream failed', e)
        c.bus.emit('ask:chunk', { runId, delta: 'Sorry, something went wrong answering that.' })
        c.bus.emit('ask:done', { runId, citations: [], usedLLM: false, noEvidence: true })
      }
    })()
    return { runId }
  })

  c.registry.handle('ai:draftReply', ({ threadId, instruction }) => {
    const runId = randomUUID()
    void (async () => {
      try {
        const result = await c.smartReply.draftReplyStream(
          threadId,
          (delta) => c.bus.emit('ai:chunk', { runId, delta }),
          instruction
        )
        c.bus.emit('ai:done', { runId, text: result.text })
      } catch (e) {
        c.logger.error('ai:draftReply failed', e)
        c.bus.emit('ai:done', { runId, text: '' })
      }
    })()
    return { runId }
  })
}
