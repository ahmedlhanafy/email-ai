import type { AppApi } from '@shared/ipc/types'

declare global {
  interface Window {
    api: AppApi
  }

  /** Vite/electron-vite-injected env. `DEV` is true under `npm run dev`, false in packaged builds. */
  interface ImportMetaEnv {
    readonly DEV: boolean
    readonly PROD: boolean
    readonly MODE: string
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv
  }
}

export {}
