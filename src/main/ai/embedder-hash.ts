/**
 * Deterministic, dependency-free fallback embedder. Produces a normalized bag-of-token-hashes
 * vector. NOT semantically strong, but it guarantees embeddings + vector search work fully offline
 * with zero model download — so the app is usable immediately and the real transformers.js embedder
 * can take over once its model is cached. Same dimension as the configured model.
 */
export class HashEmbedder {
  constructor(private dim: number) {}

  embedOne(text: string): Float32Array {
    const v = new Float32Array(this.dim)
    const tokens = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 1)

    for (const tok of tokens) {
      // two independent hashes → signed bucket, reduces collisions
      const h1 = fnv1a(tok) % this.dim
      const h2 = fnv1a(`#${tok}`) % this.dim
      v[h1] += 1
      v[h2] += tok.length > 4 ? 1 : 0.5
    }

    // L2 normalize so cosine/L2 distance is meaningful
    let norm = 0
    for (let i = 0; i < this.dim; i++) norm += v[i] * v[i]
    norm = Math.sqrt(norm) || 1
    for (let i = 0; i < this.dim; i++) v[i] /= norm
    return v
  }

  embed(texts: string[]): Float32Array[] {
    return texts.map((t) => this.embedOne(t))
  }
}

function fnv1a(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}
