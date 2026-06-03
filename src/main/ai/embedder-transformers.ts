import {
  pipeline,
  env,
  type FeatureExtractionPipeline,
  type ProgressInfo
} from '@huggingface/transformers'
import type { Logger } from '../core/logger'

/** A coarse model-load progress update, normalized from transformers.js's per-file callbacks. */
export interface ModelProgress {
  phase: 'downloading' | 'ready'
  loaded?: number
  total?: number
  pct?: number
}

/** Sink the embedder reports load progress to (OnDeviceAI bridges this onto the IPC event bus). */
export type ModelProgressSink = (p: ModelProgress) => void

/**
 * On-device embeddings via transformers.js (ONNX runtime). Lazy-loads + caches the model on first
 * use; downloads from the HF hub once, then runs fully locally. Nothing leaves the device.
 *
 * The first run downloads hundreds of MB; we surface progress via the optional `onProgress` sink so
 * the renderer can show a non-blocking "Downloading on-device AI model… NN%" banner instead of
 * looking hung. transformers.js emits per-file callbacks; we aggregate them into a single percent.
 */
export class TransformersEmbedder {
  private pipe: FeatureExtractionPipeline | null = null
  private loading: Promise<FeatureExtractionPipeline> | null = null
  /** Per-file byte totals/loaded, keyed by file name, so we can aggregate an overall percent. */
  private files = new Map<string, { loaded: number; total: number }>()

  constructor(
    private model: string,
    cacheDir: string,
    private log: Logger,
    private onProgress?: ModelProgressSink
  ) {
    env.cacheDir = cacheDir
    // Allow remote download on first run; afterwards the local cache is used.
    env.allowRemoteModels = true
  }

  /**
   * Aggregate transformers.js's per-file progress events into one overall percent + byte totals, and
   * forward to the sink. Only 'progress' events carry byte counts; 'initiate'/'download'/'done' just
   * register a file so the denominator is stable as more files start.
   */
  private handleProgress(info: ProgressInfo): void {
    if (!this.onProgress) return
    if (info.status === 'progress') {
      this.files.set(info.file, { loaded: info.loaded ?? 0, total: info.total ?? 0 })
    } else if (info.status === 'initiate' || info.status === 'download') {
      if (!this.files.has(info.file)) this.files.set(info.file, { loaded: 0, total: 0 })
    } else {
      return
    }
    let loaded = 0
    let total = 0
    for (const f of this.files.values()) {
      loaded += f.loaded
      total += f.total
    }
    const out: ModelProgress = { phase: 'downloading' }
    if (total > 0) {
      out.loaded = loaded
      out.total = total
      out.pct = Math.min(100, Math.round((loaded / total) * 100))
    }
    this.onProgress(out)
  }

  private load(): Promise<FeatureExtractionPipeline> {
    if (this.pipe) return Promise.resolve(this.pipe)
    if (!this.loading) {
      this.log.info(`loading embedding model ${this.model} (first run downloads it)`)
      // The transformers.js pipeline() overloads produce a union too large for tsc; narrow it.
      const makePipeline = pipeline as unknown as (
        task: 'feature-extraction',
        model: string,
        opts: { progress_callback?: (info: ProgressInfo) => void }
      ) => Promise<FeatureExtractionPipeline>
      // Fold side effects into the returned chain so there is exactly ONE promise — a separate
      // floating `.then` would surface an unhandled rejection when the model fails to load.
      this.loading = makePipeline('feature-extraction', this.model, {
        progress_callback: (info) => this.handleProgress(info)
      }).then((p) => {
        this.pipe = p
        this.files.clear()
        this.log.info('embedding model ready')
        this.onProgress?.({ phase: 'ready' })
        return p
      })
      // If loading fails, clear the cached promise so a later call can retry a fresh download.
      this.loading.catch(() => {
        this.loading = null
        this.files.clear()
      })
    }
    return this.loading
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    const pipe = await this.load()
    const output = await pipe(texts, { pooling: 'mean', normalize: true })
    const rows = output.tolist() as number[][]
    return rows.map((r) => Float32Array.from(r))
  }
}
