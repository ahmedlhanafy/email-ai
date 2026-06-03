import { pipeline, env, type FeatureExtractionPipeline } from '@huggingface/transformers'
import type { Logger } from '../core/logger'

/**
 * On-device embeddings via transformers.js (ONNX runtime). Lazy-loads + caches the model on first
 * use; downloads from the HF hub once, then runs fully locally. Nothing leaves the device.
 */
export class TransformersEmbedder {
  private pipe: FeatureExtractionPipeline | null = null
  private loading: Promise<FeatureExtractionPipeline> | null = null

  constructor(
    private model: string,
    cacheDir: string,
    private log: Logger
  ) {
    env.cacheDir = cacheDir
    // Allow remote download on first run; afterwards the local cache is used.
    env.allowRemoteModels = true
  }

  private load(): Promise<FeatureExtractionPipeline> {
    if (this.pipe) return Promise.resolve(this.pipe)
    if (!this.loading) {
      this.log.info(`loading embedding model ${this.model} (first run downloads it)`)
      // The transformers.js pipeline() overloads produce a union too large for tsc; narrow it.
      const makePipeline = pipeline as unknown as (
        task: 'feature-extraction',
        model: string
      ) => Promise<FeatureExtractionPipeline>
      // Fold side effects into the returned chain so there is exactly ONE promise — a separate
      // floating `.then` would surface an unhandled rejection when the model fails to load.
      this.loading = makePipeline('feature-extraction', this.model).then((p) => {
        this.pipe = p
        this.log.info('embedding model ready')
        return p
      })
      // If loading fails, clear the cached promise so a later call can retry a fresh download.
      this.loading.catch(() => {
        this.loading = null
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
