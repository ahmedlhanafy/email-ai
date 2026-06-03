import type { IpcRequestMap, IpcEventMap } from './contract'

/** Uniform result envelope. Every invoke resolves to this; renderer unwraps + throws on error. */
export type IpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: IpcError }

export interface IpcError {
  message: string
  code?: string
  stack?: string
}

export type Unsubscribe = () => void

/** The typed surface exposed on window.api by the preload bridge. */
export interface AppApi {
  invoke<C extends keyof IpcRequestMap>(
    channel: C,
    payload: IpcRequestMap[C]['req']
  ): Promise<IpcResult<IpcRequestMap[C]['res']>>

  on<E extends keyof IpcEventMap>(
    channel: E,
    listener: (payload: IpcEventMap[E]) => void
  ): Unsubscribe

  once<E extends keyof IpcEventMap>(
    channel: E,
    listener: (payload: IpcEventMap[E]) => void
  ): Unsubscribe
}
