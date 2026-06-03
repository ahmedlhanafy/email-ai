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
        this.repos.tx(() => {
          ids.forEach((id, i) => {
            this.repos.search.upsertVec(id, Array.from(vectors[i]))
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
