/**
 * DECISION (WS6): on-device AI (embeddings + chat + chatStream) runs IN-PROCESS in main, NOT in this
 * utility process.
 *
 * Why in-process: embeddings already run off the critical path. Backfill (indexer.backfillPending)
 * is awaited only after the startup sync promise resolves and yields between batches, so a slow embed
 * never blocks IPC handling on the main event loop in practice. Moving the transformers.js / Ollama /
 * cloud stack behind a MessagePort RPC would mean duplicating the entire AIService surface (embed,
 * chat, streaming chunk fan-out, SecretStore key handling, capability probing) across the process
 * boundary — a large, risky change for no current correctness win. If main-thread embedding latency
 * becomes a measured problem, revisit by porting OnDeviceAI.embed() (only) behind this port.
 *
 * This file is therefore a NEUTRALIZED no-op: it stays a registered electron-vite build entry (so the
 * bundle config is untouched) but does NO work and is NOT spawned by main. To prevent a future caller
 * from silently depending on a stub that returns fake results, any job it receives is rejected.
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
    parentPort.postMessage({
      id: job.id,
      ok: false,
      error: 'ai-worker is neutralized; AI runs in-process in main (see file header).'
    })
  })
  parentPort.start()
}

export {}
