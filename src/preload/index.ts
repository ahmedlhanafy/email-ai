import { contextBridge, ipcRenderer } from 'electron'
import type { AppApi } from '@shared/ipc/types'

/**
 * The ONLY bridge. Exposes a single generic `window.api` surface.
 * Security: contextIsolation + sandbox are on; the renderer never touches ipcRenderer directly.
 * Channel validity is enforced by main (only registered channels have handlers) and by the
 * shared TS contract at compile time.
 */
const api: AppApi = {
  invoke: (channel, payload) => ipcRenderer.invoke(channel as string, payload),

  on: (channel, listener) => {
    const handler = (_e: unknown, payload: unknown) => listener(payload as never)
    ipcRenderer.on(channel as string, handler)
    return () => {
      ipcRenderer.removeListener(channel as string, handler)
    }
  },

  once: (channel, listener) => {
    const handler = (_e: unknown, payload: unknown) => listener(payload as never)
    ipcRenderer.once(channel as string, handler)
    return () => {
      ipcRenderer.removeListener(channel as string, handler)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
