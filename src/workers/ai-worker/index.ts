/**
 * AI EMBEDDING WORKER (utilityProcess host).
 *
 * Hosts the real transformers.js / ONNX embedder OFF the Electron main thread. The pipeline call in
 * TransformersEmbedder.embed() runs synchronously inside ONNX and blocks V8 for the duration of the
 * inference; doing that on the main process would jank the UI (IPC stalls while a batch embeds). This
 * worker moves that single CPU-bound step into a separate process so the main event loop stays free.
 *
 * It reuses the SAME TransformersEmbedder ML class (no duplicated pipeline logic) — only the execution
 * context changes. The parent side is src/main/ai/embedder-worker.ts (WorkerEmbedder), which speaks
 * the message protocol below and exposes an interface identical to TransformersEmbedder so OnDeviceAI
 * can swap the two 1:1. If this worker crashes, the parent rejects in-flight embeds and OnDeviceAI
 * degrades permanently to its hash embedder — the app stays usable.
 *
 * Protocol (each message arrives as `e.data`):
 *   parent -> worker:
 *     { kind:'init', model, cacheDir }      construct the embedder (lazy-loads on first embed)
 *     { id, kind:'embed', texts }           run one embed batch
 *   worker -> parent:
 *     { type:'progress', progress }         model-download/load progress (forwarded to the sink)
 *     { id, ok:true, vectors }              embed success (vectors: Float32Array[])
 *     { id, ok:false, error }               embed failure
 *
 * Embed jobs are SERIALIZED through a promise chain so two concurrent 'embed' messages never re-enter
 * the single ONNX pipeline simultaneously. The 'init' message is handled synchronously (not queued).
 */
import type { MessagePortMain } from 'electron'
import { TransformersEmbedder, type ModelProgress } from '../../main/ai/embedder-transformers'
import type { Logger } from '../../main/core/logger'

interface InitMsg {
  kind: 'init'
  model: string
  cacheDir: string
}

interface EmbedMsg {
  id: number
  kind: 'embed'
  texts: string[]
}

type InboundMsg = InitMsg | EmbedMsg

const parentPort = (process as unknown as { parentPort?: MessagePortMain }).parentPort

if (parentPort) {
  const port = parentPort

  /**
   * Console-based Logger shim. We deliberately do NOT import electron-log here: it may not initialize
   * correctly inside a utility process, and the worker's logs are not the primary diagnostic surface
   * (the parent logs lifecycle/crash events). console.* is captured by the parent's stdio.
   */
  const log: Logger = {
    debug: (...a) => console.log(...a),
    info: (...a) => console.log(...a),
    warn: (...a) => console.warn(...a),
    error: (...a) => console.error(...a),
    child: () => log
  }

  let embedder: TransformersEmbedder | null = null
  /** Serializes embed jobs so the single ONNX pipeline is never re-entered concurrently. */
  let queue: Promise<void> = Promise.resolve()
  /**
   * Sticky failure latch. TransformersEmbedder.load() clears its cached promise on failure so a later
   * call can retry a fresh download — but with N embeds already queued (e.g. a search query firing
   * during backfill), each would re-attempt a full model download before failing. Once any embed
   * fails we latch this so the remaining queued jobs fail fast; OnDeviceAI has already dropped to the
   * hash embedder after the first rejection, so retrying here only burns bandwidth.
   */
  let failedError: string | null = null

  async function handleEmbed(job: EmbedMsg): Promise<void> {
    if (!embedder) {
      port.postMessage({ id: job.id, ok: false, error: 'embedder not initialized' })
      return
    }
    if (failedError !== null) {
      port.postMessage({ id: job.id, ok: false, error: failedError })
      return
    }
    try {
      const vectors = await embedder.embed(job.texts)
      port.postMessage({ id: job.id, ok: true, vectors })
    } catch (err) {
      const error = String((err as { message?: string })?.message ?? err)
      failedError = error
      port.postMessage({ id: job.id, ok: false, error })
    }
  }

  port.on('message', (e: { data: InboundMsg }) => {
    const msg = e.data
    if (msg.kind === 'init') {
      // Handled synchronously: construct the embedder but do NOT eagerly load — the class lazy-loads
      // the model on the first embed() call.
      embedder = new TransformersEmbedder(msg.model, msg.cacheDir, log, (p: ModelProgress) =>
        port.postMessage({ type: 'progress', progress: p })
      )
      return
    }
    // Chain each embed onto the queue so concurrent jobs run one at a time.
    queue = queue.then(() => handleEmbed(msg))
  })

  port.start()
}

export {}
