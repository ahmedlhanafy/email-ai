import type { AppApi } from '@shared/ipc/types'

declare global {
  interface Window {
    api: AppApi
  }
}

export {}
