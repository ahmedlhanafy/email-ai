import type { DevProcess, DevStatusSnapshot } from '@shared/ipc/contract'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'

/** Stable display order for the dev status menu. */
const ORDER: DevProcess['id'][] = ['sync', 'embeddings', 'labeling', 'model', 'outbox']

/** Quiet period after which an event-only process (labeling/outbox/embeddings) decays running -> idle. */
const DECAY_MS = 1500
/** Coalesce/throttle window for 'dev:status' emits (at most ~4×/sec). */
const EMIT_THROTTLE_MS = 250

/** Capitalize a single phase word for the human detail string. */
function cap(s: string): string {
  return s.length ? s[0].toUpperCase() + s.slice(1) : s
}

/**
 * Dev-only aggregator: taps the in-process EventBus and maintains a live snapshot of background work
 * (mail sync, embeddings, labeling, AI model download, outbox), pushed to the renderer as a throttled
 * 'dev:status' event. Constructed only in unpackaged/dev builds; no repo queries needed for v1.
 */
export class DevStatusService {
  private procs = new Map<DevProcess['id'], DevProcess>()
  /** bus unsubscribe handles, cleared on dispose. */
  private offs: Array<() => void> = []
  /** per-process decay timers (event-only processes flip running -> idle when quiet). */
  private decayTimers = new Map<DevProcess['id'], ReturnType<typeof setTimeout>>()
  /** single pending throttled emit. */
  private emitTimer: ReturnType<typeof setTimeout> | null = null
  /** session-cumulative counters. */
  private labelCount = 0
  private outboxCount = 0
  private embeddedTotal = 0

  constructor(
    private bus: EventBus,
    private log: Logger
  ) {
    const now = Date.now()
    const seed = (id: DevProcess['id'], label: string): void => {
      this.procs.set(id, { id, label, state: 'idle', detail: 'Idle', updatedAt: now })
    }
    seed('sync', 'Mail sync')
    seed('embeddings', 'Embeddings')
    seed('labeling', 'Labeling')
    seed('model', 'AI model')
    seed('outbox', 'Outbox')
  }

  /** Subscribe to the relevant bus events. Idempotent enough for a single dev-startup call. */
  start(): void {
    this.log.debug('dev status aggregator started')

    this.offs.push(
      this.bus.on('sync:progress', (p) => {
        const detail = `${cap(p.phase)} ${p.done}${p.total != null ? ' / ' + p.total : ''}`
        this.update('sync', {
          state: 'running',
          detail,
          progress: p.total ? p.done / p.total : undefined
        })
      })
    )

    this.offs.push(
      this.bus.on('sync:status', (s) => {
        // Terminal/idle phases settle sync; active phases leave whatever sync:progress set.
        if (s.phase === 'idle' || s.phase === 'incremental') {
          this.update('sync', { state: 'idle', detail: 'Up to date', progress: undefined })
        } else if (s.phase === 'error') {
          this.update('sync', { state: 'error', detail: 'Sync error', progress: undefined })
        }
      })
    )

    this.offs.push(
      this.bus.on('embedding:progress', (e) => {
        this.embeddedTotal = e.indexed
        if (e.pending > 0) {
          this.update('embeddings', {
            state: 'running',
            detail: `Indexed ${e.indexed}, ${e.pending} pending`,
            progress: undefined
          })
          // A burst may stop arriving without a pending===0 batch; decay to idle when quiet.
          this.armDecay('embeddings', 'Up to date')
        } else {
          this.clearDecay('embeddings')
          this.update('embeddings', { state: 'done', detail: 'Up to date', progress: undefined })
        }
      })
    )

    this.offs.push(
      this.bus.on('labels:assigned', (e) => {
        this.labelCount += e.count
        this.update('labeling', {
          state: 'running',
          detail: `${this.labelCount} labeled`,
          count: this.labelCount
        })
        this.armDecay('labeling', `${this.labelCount} labeled`)
      })
    )

    this.offs.push(
      this.bus.on('ai:modelProgress', (m) => {
        if (m.phase === 'downloading') {
          this.update('model', {
            state: 'running',
            detail: `Downloading ${m.pct ?? '…'}%`,
            progress: m.pct != null ? m.pct / 100 : undefined
          })
        } else if (m.phase === 'ready') {
          this.update('model', { state: 'done', detail: 'Ready', progress: undefined })
        } else {
          this.update('model', { state: 'idle', detail: 'Hash fallback', progress: undefined })
        }
      })
    )

    this.offs.push(
      this.bus.on('mail:sent', () => {
        this.outboxCount += 1
        this.update('outbox', {
          state: 'running',
          detail: `Sent ${this.outboxCount}`,
          count: this.outboxCount
        })
        this.armDecay('outbox', `Sent ${this.outboxCount}`)
      })
    )
  }

  /** Current snapshot in fixed order, with overall derived per the contract. */
  snapshot(): DevStatusSnapshot {
    const processes = ORDER.map((id) => ({ ...this.procs.get(id)! }))
    const overall: DevStatusSnapshot['overall'] = processes.some((p) => p.state === 'error')
      ? 'error'
      : processes.some((p) => p.state === 'running')
        ? 'running'
        : 'idle'
    return { processes, overall }
  }

  /** Clear all timers + unsubscribe from the bus. */
  dispose(): void {
    for (const off of this.offs) off()
    this.offs = []
    for (const t of this.decayTimers.values()) clearTimeout(t)
    this.decayTimers.clear()
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
  }

  /** Merge a patch into a process (bumping updatedAt), clear its decay if it became non-running, emit. */
  private update(id: DevProcess['id'], patch: Partial<Omit<DevProcess, 'id' | 'label'>>): void {
    const prev = this.procs.get(id)!
    const next: DevProcess = { ...prev, ...patch, updatedAt: Date.now() }
    // `progress` is intentionally cleared when patch carries `progress: undefined`.
    if ('progress' in patch && patch.progress === undefined) delete next.progress
    this.procs.set(id, next)
    if (next.state !== 'running') this.clearDecay(id)
    this.scheduleEmit()
  }

  /** (Re)arm the per-process quiet-period timer that flips running -> idle with a calm detail. */
  private armDecay(id: DevProcess['id'], idleDetail: string): void {
    this.clearDecay(id)
    this.decayTimers.set(
      id,
      setTimeout(() => {
        this.decayTimers.delete(id)
        const prev = this.procs.get(id)!
        if (prev.state !== 'running') return
        this.procs.set(id, { ...prev, state: 'idle', detail: idleDetail, updatedAt: Date.now() })
        this.scheduleEmit()
      }, DECAY_MS)
    )
  }

  private clearDecay(id: DevProcess['id']): void {
    const t = this.decayTimers.get(id)
    if (t) {
      clearTimeout(t)
      this.decayTimers.delete(id)
    }
  }

  /** Throttle/coalesce emits to at most once per EMIT_THROTTLE_MS via a single pending timer. */
  private scheduleEmit(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.bus.emit('dev:status', this.snapshot())
    }, EMIT_THROTTLE_MS)
  }
}
