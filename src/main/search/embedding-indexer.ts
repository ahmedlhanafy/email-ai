import type { MessageId } from '@shared/domain/ids'
import type { ChangeSet } from '@shared/domain/events'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'
import { yieldToEventLoop } from '../core/event-loop'
import { stripQuotedAndSignature } from '../ai/text-clean'
import { DOC_EMBED_PREFIX, EMBED_SCHEME_VERSION } from './embed-scheme'

const BATCH = 16

/**
 * Drives embedding generation off the sync ChangeSet fan-out: new/changed messages are embedded
 * (off the UI; all in main) and stored in sqlite-vec, then flagged has_embedding. Runs a low-priority
 * backfill for anything still unembedded at startup.
 */
export class EmbeddingIndexer {
  private queue: MessageId[] = []
  private running = false

  constructor(
    private repos: Repositories,
    private ai: AIService,
    private bus: EventBus,
    private log: Logger
  ) {}

  onChangeSet(cs: ChangeSet): void {
    for (const it of cs.items) if (!it.deleted) this.queue.push(it.messageId)
    void this.drain()
  }

  /**
   * Resolve the live embedding backend (a tiny probe forces transformers-vs-hash selection), then
   * reconcile the vec index: if the active {backend, embedDim} differs from what the index was built
   * with, drop+recreate the vec table and reset has_embedding so backfillPending() re-embeds
   * everything fresh. Idempotent + resumable. Call once at startup before backfillPending().
   */
  async reconcileBackend(): Promise<void> {
    // One throwaway embed forces the backend to resolve (transformers load or hash fallback) so
    // capabilities() reports the backend that will actually be used for this run.
    try {
      await this.ai.embed(['x'])
    } catch (e) {
      this.log.warn('embed backend probe failed; proceeding with reported capabilities', e)
    }
    const caps = this.ai.capabilities()
    // Fold the prefix/cleaning scheme version into the reconcile key so a scheme change (not just a
    // backend/dim change) also triggers a rebuild — mixing prefixed and unprefixed vectors corrupts
    // similarity, so existing indexes must re-embed when the scheme bumps.
    const rebuilt = this.repos.tx(() =>
      this.repos.search.reconcileEmbedBackend(caps.embedBackend, caps.embedDim, EMBED_SCHEME_VERSION)
    )
    if (rebuilt) {
      this.log.warn(
        `embedding scheme/backend changed to ${caps.embedBackend}/${caps.embedDim}/v${EMBED_SCHEME_VERSION}; rebuilt vec index, re-embedding`
      )
    }
  }

  async backfillPending(): Promise<void> {
    const pending = this.repos.messages.listUnembedded(2000)
    for (const p of pending) this.queue.push(p.id)
    await this.drain()
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length > 0) {
        // embed() may resolve from the synchronous hash fallback. Without a real macrotask yield,
        // thousands of fallback batches can monopolize Electron's main thread despite the awaits.
        await yieldToEventLoop()
        const batch = this.queue.splice(0, BATCH)
        // bge is asymmetric: prefix documents with the retrieval instruction. Gate on the active
        // backend so the hash fallback (prefix-insensitive) is left untouched.
        const docPrefix = this.ai.capabilities().embedBackend === 'transformers' ? DOC_EMBED_PREFIX : ''
        const texts: string[] = []
        const ids: MessageId[] = []
        for (const id of batch) {
          const m = this.repos.messages.get(id)
          if (!m) continue
          ids.push(id)
          // Strip quoted reply chains + signatures BEFORE truncation so the 4000-char budget is spent
          // on real content, not boilerplate that buries the signal and corrupts vec recall.
          const cleanBody = stripQuotedAndSignature(m.bodyText)
          texts.push(`${docPrefix}${m.subject}\n\n${cleanBody}`.slice(0, 4000))
        }
        if (ids.length === 0) continue

        const vectors = await this.ai.embed(texts)
        // Read the ACTUAL backend/dim after embedding (embed() resolves transformers vs hash lazily
        // and may fall back mid-run); we tag each stored vector with it so a later backend switch is
        // detected and re-embedded rather than silently mixing incompatible vectors.
        const caps = this.ai.capabilities()
        this.repos.tx(() => {
          ids.forEach((id, i) => {
            this.repos.search.upsertVec(id, Array.from(vectors[i]), caps.embedBackend, caps.embedDim)
            this.repos.messages.markEmbedded(id, true)
          })
        })
        this.bus.emit('embedding:progress', {
          indexed: ids.length,
          pending: this.queue.length
        })
      }
    } catch (e) {
      this.log.error('embedding indexer failed', e)
    } finally {
      this.running = false
    }
  }
}
