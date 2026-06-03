import type { MessageId } from '@shared/domain/ids'
import type { ChangeSet } from '@shared/domain/events'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'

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
    const rebuilt = this.repos.tx(() =>
      this.repos.search.reconcileEmbedBackend(caps.embedBackend, caps.embedDim)
    )
    if (rebuilt) {
      this.log.warn(
        `embedding backend changed to ${caps.embedBackend}/${caps.embedDim}; rebuilt vec index, re-embedding`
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
        const batch = this.queue.splice(0, BATCH)
        const texts: string[] = []
        const ids: MessageId[] = []
        for (const id of batch) {
          const m = this.repos.messages.get(id)
          if (!m) continue
          ids.push(id)
          texts.push(`${m.subject}\n\n${m.bodyText}`.slice(0, 4000))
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
