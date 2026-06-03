/**
 * Utility process for on-device AI (embeddings + chat). Fleshed out in Phase 3.
 * Receives jobs over parentPort and returns results. NEVER opens the DB — it returns
 * results to main, which performs all writes.
 */
import type { MessagePortMain } from 'electron'

interface WorkerJob {
  id: number
  kind: string
  payload: unknown
}

const parentPort = (process as unknown as { parentPort?: MessagePortMain }).parentPort

if (parentPort) {
  parentPort.on('message', (e: { data: WorkerJob }) => {
    const job = e.data
    // Phase 3 will dispatch on job.kind (embed | chat | chatStream).
    parentPort.postMessage({ id: job.id, ok: true, result: null })
  })
  parentPort.start()
}

export {}
