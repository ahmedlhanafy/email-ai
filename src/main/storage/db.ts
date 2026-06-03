import Database from 'better-sqlite3'
import * as sqliteVec from 'sqlite-vec'
import type { Logger } from '../core/logger'

export type DB = Database.Database

/** Open the single SQLite database, set pragmas, and load the sqlite-vec extension. */
export function openDatabase(dbFile: string, log: Logger): DB {
  const db = new Database(dbFile)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('synchronous = NORMAL')

  sqliteVec.load(db)
  const row = db.prepare('select vec_version() as v').get() as { v: string }
  const sqliteRow = db.prepare('select sqlite_version() as v').get() as { v: string }
  log.info(`sqlite ${sqliteRow.v} · sqlite-vec ${row.v} · ${dbFile}`)
  return db
}

export function hasVec(db: DB): boolean {
  try {
    db.prepare('select vec_version()').get()
    return true
  } catch {
    return false
  }
}
