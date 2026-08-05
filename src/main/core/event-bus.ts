import type { IpcEventMap } from '@shared/ipc/contract'
import type { IpcRegistry } from '../ipc/registry'

type AnyListener = (payload: unknown) => void

/**
 * Internal main-process event bus. Modules emit domain events here; the bus both notifies
 * in-process subscribers (e.g. background services listening for ChangeSets) and forwards to all renderer
 * windows via the IpcRegistry. Decouples emitters from webContents.
 */
export class EventBus {
  private listeners = new Map<string, Set<AnyListener>>()

  constructor(private registry: IpcRegistry) {}

  emit<E extends keyof IpcEventMap>(channel: E, payload: IpcEventMap[E]): void {
    // forward to renderer
    this.registry.emit(channel, payload)
    // notify in-process listeners
    const ls = this.listeners.get(channel as string)
    if (ls) for (const l of ls) l(payload)
  }

  on<E extends keyof IpcEventMap>(
    channel: E,
    listener: (payload: IpcEventMap[E]) => void
  ): () => void {
    const key = channel as string
    let set = this.listeners.get(key)
    if (!set) {
      set = new Set()
      this.listeners.set(key, set)
    }
    set.add(listener as AnyListener)
    return () => {
      this.listeners.get(key)?.delete(listener as AnyListener)
    }
  }
}
