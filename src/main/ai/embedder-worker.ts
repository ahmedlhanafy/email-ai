import { join } from 'path'
import { utilityProcess, type UtilityProcess } from 'electron'
import type { Logger } from '../core/logger'
import type { ModelProgress, ModelProgressSink } from './embedder-transformers'

/**
 * Embedder that runs the ONNX (transformers.js) inference in a utility process to keep the Electron
 * main thread free. TransformersEmbedder.embed() blocks V8 synchronously while ONNX runs; doing that
 * on the main process janks the UI (IPC stalls during a batch). This class spawns a child process
 * (src/workers/ai-worker) that hosts the SAME TransformersEmbedder and proxies embed() calls to it
 * over a MessagePort.
 *
 * The public surface is IDENTICAL to TransformersEmbedder (same constructor args, same embed()), so
 * OnDeviceAI swaps the two 1:1. If the worker fails or crashes, embed() REJECTS — which is exactly
 * what OnDeviceAI.embed() catches to drop permanently to its deterministic hash embedder (the app
 * stays usable; search + labeling keep working). dispose() tears the worker down on quit.
 */

/** The built worker path, relative to the main process __dirname (electron-vite emits it here). */
const workerRelPath = 'workers/ai-worker.js'

/**
 * Idle watchdog. If the worker goes silent for this long while embeds are in flight — a stalled model
 * download (no progress callbacks), a wedged ONNX run — we reject the pending embeds and kill the
 * worker so OnDeviceAI degrades to its hash embedder instead of awaiting a reply that never comes.
 * Healthy first-run downloads emit progress messages frequently, each of which re-arms the timer, so
 * this only trips on a genuine stall, not on a slow-but-progressing download.
 */
const IDLE_TIMEOUT_MS = 90_000

/** A pending embed job awaiting its reply from the worker. */
interface Pending {
  resolve: (vectors: Float32Array[]) => void
  reject: (err: Error) => void
}

/** Reply shapes the worker posts back (mirrors the protocol in src/workers/ai-worker/index.ts). */
type WorkerReply =
  | { type: 'progress'; progress: ModelProgress }
  | { id: number; ok: true; vectors: Float32Array[] }
  | { id: number; ok: false; error: string }

export class WorkerEmbedder {
  private child: UtilityProcess | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  /** Re-armed on every worker message; fires if the worker stalls while embeds are pending. */
  private watchdog: ReturnType<typeof setTimeout> | null = null

  constructor(
    private model: string,
    private cacheDir: string,
    private log: Logger,
    private onProgress?: ModelProgressSink
  ) {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return []
    this.ensure()
    const child = this.child
    if (!child) throw new Error('embedder worker unavailable')
    const id = this.nextId++
    return new Promise<Float32Array[]>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.armWatchdog()
      child.postMessage({ id, kind: 'embed', texts })
    })
  }

  /**
   * (Re)arm the idle watchdog: clear any existing timer, then start a fresh one only if embeds are
   * still in flight. Called when a job is queued and after every worker message, so a steady stream of
   * progress/replies keeps the worker alive while true silence eventually trips onIdleTimeout().
   */
  private armWatchdog(): void {
    if (this.watchdog) clearTimeout(this.watchdog)
    this.watchdog = null
    if (this.pending.size === 0) return
    this.watchdog = setTimeout(() => this.onIdleTimeout(), IDLE_TIMEOUT_MS)
    // Don't let the watchdog timer alone keep the app event loop (and thus the process) alive on quit.
    this.watchdog.unref?.()
  }

  /** The worker went silent with embeds pending: reject them (→ hash fallback) and kill the wedged child. */
  private onIdleTimeout(): void {
    this.watchdog = null
    this.log.warn('embedder worker stalled; rejecting in-flight embeds and tearing it down')
    const child = this.child
    this.child = null
    const err = new Error('embedder worker timed out')
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
    child?.kill()
  }

  /** Spawn the worker if not already alive, wire its message/exit handlers, and send the init message. */
  private ensure(): void {
    if (this.child) return
    const modulePath = join(__dirname, workerRelPath)
    const child = utilityProcess.fork(modulePath, [], { serviceName: 'ai-embedder' })
    this.child = child

    child.on('message', (msg: WorkerReply) => {
      // Any message is proof of life — re-arm the watchdog around whatever is still pending.
      if ('type' in msg) {
        this.onProgress?.(msg.progress)
        this.armWatchdog()
        return
      }
      const p = this.pending.get(msg.id)
      this.pending.delete(msg.id)
      this.armWatchdog()
      if (!p) return
      if (msg.ok) p.resolve(msg.vectors)
      else p.reject(new Error(msg.error))
    })

    // A V8 FatalError (e.g. OOM during ONNX inference) emits 'error'; an unhandled one would throw in
    // the MAIN process and crash the app, defeating the isolation. Log it and let the following 'exit'
    // reject the pending embeds.
    child.on('error', (err) => this.log.error('embedder worker error', err))

    // A crash/exit surfaces as rejections for every in-flight embed so OnDeviceAI falls back to hash.
    child.on('exit', (code) => {
      this.log.warn('embedder worker exited', code)
      if (this.watchdog) clearTimeout(this.watchdog)
      this.watchdog = null
      const err = new Error(`embedder worker exited (code ${code})`)
      for (const p of this.pending.values()) p.reject(err)
      this.pending.clear()
      this.child = null
    })

    child.postMessage({ kind: 'init', model: this.model, cacheDir: this.cacheDir })
  }

  /** Tear the worker down (on quit). Rejects + clears any in-flight embeds. */
  dispose(): void {
    if (this.watchdog) clearTimeout(this.watchdog)
    this.watchdog = null
    if (!this.child) return
    const child = this.child
    this.child = null
    child.kill()
    const err = new Error('embedder worker disposed')
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
  }
}
