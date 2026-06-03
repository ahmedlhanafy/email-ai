import { app } from 'electron'
import { join } from 'path'
import { mkdirSync } from 'fs'

/** Centralized resolution of on-disk locations so no module hardcodes paths. */
export interface AppPaths {
  userData: string
  dataDir: string
  dbFile: string
  modelCache: string
  logDir: string
}

export function resolvePaths(): AppPaths {
  const userData = app.getPath('userData')
  const dataDir = join(userData, 'data')
  const modelCache = join(userData, 'models')
  const logDir = join(userData, 'logs')
  for (const dir of [dataDir, modelCache, logDir]) {
    mkdirSync(dir, { recursive: true })
  }
  return {
    userData,
    dataDir,
    dbFile: join(dataDir, 'email-ai.db'),
    modelCache,
    logDir
  }
}
