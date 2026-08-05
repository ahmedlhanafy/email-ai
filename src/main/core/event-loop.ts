/**
 * Give Electron's main-process event loop a macrotask turn.
 *
 * Awaiting an already-resolved promise only drains more microtasks, so a long async loop can still
 * starve IPC, window events, and timers. Background services call this between bounded batches to
 * keep the app interactive while preserving main-process ownership of SQLite writes.
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}
