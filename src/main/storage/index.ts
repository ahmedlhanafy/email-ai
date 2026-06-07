import { openDatabase, type DB } from './db'
import { runMigrations } from './migrations'
import { Repositories } from './repositories'
import type { CoreContainer } from '../core/service-container'

export interface StorageHandle {
  db: DB
  repos: Repositories
}

/** Open the database, run migrations, build repositories, seed AI labels. */
export function initStorage(c: CoreContainer): StorageHandle {
  const cfg = c.config.get()
  const db = openDatabase(c.paths.dbFile, c.logger.child('db'))
  runMigrations(db, { embeddingDim: cfg.embeddingDim }, c.logger.child('migrate'))
  const repos = new Repositories(db)
  repos.labels.ensureAiLabels()
  repos.labels.pruneLeakedProviderLabels()
  return { db, repos }
}

export { Repositories } from './repositories'
export type { DB } from './db'
