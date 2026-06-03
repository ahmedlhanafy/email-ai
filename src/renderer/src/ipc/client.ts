import { useEffect, useRef } from 'react'
import type { IpcRequestMap, IpcEventMap } from '@shared/ipc/contract'

/** Invoke a main-process handler; unwraps the IpcResult and throws on error. */
export async function invoke<C extends keyof IpcRequestMap>(
  channel: C,
  payload: IpcRequestMap[C]['req']
): Promise<IpcRequestMap[C]['res']> {
  const res = await window.api.invoke(channel, payload)
  if (!res.ok) throw new Error(res.error.message)
  return res.value
}

/** Subscribe to a main-process event for the lifetime of the component. */
export function useIpcEvent<E extends keyof IpcEventMap>(
  channel: E,
  listener: (payload: IpcEventMap[E]) => void
): void {
  const ref = useRef(listener)
  ref.current = listener
  useEffect(() => {
    const unsub = window.api.on(channel, (p) => ref.current(p))
    return unsub
  }, [channel])
}
