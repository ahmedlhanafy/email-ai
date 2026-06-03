import { safeStorage } from 'electron'
import { join } from 'path'
import { readFileSync, existsSync } from 'fs'
import type { AppPaths } from './paths'
import type { Logger } from './logger'
import { atomicWriteFileSync } from './atomic-write'

/**
 * Encrypted key/value store for OAuth tokens and (future) BYOK cloud keys.
 * Uses Electron safeStorage (OS-backed) when available; falls back to plaintext-on-disk in dev
 * environments without an OS keyring (logged loudly).
 */
export class SecretStore {
  private file: string
  private data: Record<string, string> = {}
  private encryptionOk: boolean

  constructor(paths: AppPaths, private log: Logger) {
    this.file = join(paths.userData, 'secrets.json')
    this.encryptionOk = safeStorage.isEncryptionAvailable()
    if (!this.encryptionOk) {
      this.log.warn('safeStorage unavailable — secrets stored UNENCRYPTED (dev fallback)')
    }
    if (existsSync(this.file)) {
      try {
        this.data = JSON.parse(readFileSync(this.file, 'utf8'))
      } catch {
        this.data = {}
      }
    }
  }

  set(key: string, value: string): void {
    if (this.encryptionOk) {
      this.data[key] = safeStorage.encryptString(value).toString('base64')
    } else {
      this.data[key] = `plain:${Buffer.from(value).toString('base64')}`
    }
    this.persist()
  }

  get(key: string): string | null {
    const raw = this.data[key]
    if (!raw) return null
    try {
      if (raw.startsWith('plain:')) {
        return Buffer.from(raw.slice('plain:'.length), 'base64').toString('utf8')
      }
      return safeStorage.decryptString(Buffer.from(raw, 'base64'))
    } catch (e) {
      this.log.error(`failed to decrypt secret "${key}"`, e)
      return null
    }
  }

  has(key: string): boolean {
    return key in this.data
  }

  delete(key: string): void {
    delete this.data[key]
    this.persist()
  }

  private persist(): void {
    try {
      // Atomic write: a crash mid-write must never corrupt the blob — a partial write would lose
      // ALL stored OAuth tokens at once. Write temp + fsync + rename so the file is all-or-nothing.
      atomicWriteFileSync(this.file, JSON.stringify(this.data, null, 2))
    } catch (e) {
      this.log.error('failed to persist secrets', e)
    }
  }
}
