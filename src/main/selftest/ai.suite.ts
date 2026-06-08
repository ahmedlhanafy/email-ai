import { OnDeviceAI } from '../ai/ai-service'
import { Suite, assert, assertEqual } from './harness'
import type { CoreContainer } from '../core/service-container'

export async function aiSuite(c: CoreContainer): Promise<Suite> {
  const log = c.logger.child('selftest:ai')
  const s = new Suite('ai', log)
  const dim = c.config.get().embeddingDim
  // Force the offline hash embedder so the suite never triggers a model download.
  const ai = new OnDeviceAI(c.config.get(), c.paths, log, { embedBackend: 'hash' })

  const cos = (x: Float32Array, y: Float32Array): number => {
    let sum = 0
    for (let i = 0; i < dim; i++) sum += x[i] * y[i]
    return sum
  }

  let vecs: Float32Array[] = []

  await s.check('embed returns one vector per text at the configured dim', async () => {
    vecs = await ai.embed([
      'the deposit will be applied to your first month of rent',
      'lunch on friday at the ramen place near the office',
      'invoice 1042 is overdue please remit payment'
    ])
    assertEqual(vecs.length, 3, 'three vectors')
    assert(
      vecs.every((v) => v.length === dim),
      `every vector has dim ${dim}`
    )
  })

  await s.check('embeddings are deterministic', async () => {
    const [again] = await ai.embed(['the deposit will be applied to your first month of rent'])
    let l1 = 0
    for (let i = 0; i < dim; i++) l1 += Math.abs(again[i] - vecs[0][i])
    assert(l1 < 1e-6, `expected identical embedding, L1 diff = ${l1}`)
  })

  await s.check('related text scores higher than unrelated (vector plumbing)', async () => {
    const [q] = await ai.embed(['deposit applied to first month rent'])
    const simDeposit = cos(q, vecs[0])
    const simLunch = cos(q, vecs[1])
    assert(simDeposit > simLunch, `deposit(${simDeposit.toFixed(3)}) should beat lunch(${simLunch.toFixed(3)})`)
  })

  await s.check('capabilities report dim + backend', () => {
    const caps = ai.capabilities()
    assertEqual(caps.embedDim, dim, 'capabilities dim')
    assertEqual(caps.embedBackend, 'hash', 'forced hash backend')
  })

  await s.check('chat backend probe degrades gracefully', async () => {
    const available = await ai.refreshChatAvailability()
    log.info(`ollama chat available: ${available}`)
    if (!available) {
      let threwExpected = false
      try {
        await ai.chat([{ role: 'user', content: 'hi' }], { feature: 'selftest' })
      } catch (e) {
        threwExpected = e instanceof Error && e.name === 'NoChatBackendError'
      }
      assert(threwExpected, 'expected NoChatBackendError when Ollama is down')
    } else {
      const out = await ai.chat([{ role: 'user', content: 'Reply with the single word OK.' }], { feature: 'selftest' })
      assert(typeof out === 'string' && out.length > 0, 'chat returns text when available')
    }
  })

  return s
}
