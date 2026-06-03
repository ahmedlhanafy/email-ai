import { ipcMain, BrowserWindow } from 'electron'
import type { IpcRequestMap, IpcEventMap } from '@shared/ipc/contract'
import type { IpcResult } from '@shared/ipc/types'
import type { Logger } from '../core/logger'

export type IpcHandler<C extends keyof IpcRequestMap> = (
  payload: IpcRequestMap[C]['req']
) => Promise<IpcRequestMap[C]['res']> | IpcRequestMap[C]['res']

/** Typed wrappers over ipcMain.handle + webContents.send. Every handler is wrapped in IpcResult. */
export class IpcRegistry {
  private registered = new Set<string>()

  constructor(private log: Logger) {}

  handle<C extends keyof IpcRequestMap>(channel: C, handler: IpcHandler<C>): void {
    const ch = channel as string
    if (this.registered.has(ch)) {
      this.log.warn(`handler for "${ch}" already registered; replacing`)
      ipcMain.removeHandler(ch)
    }
    this.registered.add(ch)
    ipcMain.handle(ch, async (_e, payload): Promise<IpcResult<unknown>> => {
      try {
        const value = await handler(payload as IpcRequestMap[C]['req'])
        return { ok: true, value }
      } catch (err) {
        const e = err as { message?: string; code?: string; stack?: string }
        this.log.error(`handler "${ch}" failed:`, e?.message ?? err)
        return { ok: false, error: { message: e?.message ?? String(err), code: e?.code, stack: e?.stack } }
      }
    })
  }

  emit<E extends keyof IpcEventMap>(channel: E, payload: IpcEventMap[E]): void {
    const ch = channel as string
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(ch, payload)
    }
  }
}
