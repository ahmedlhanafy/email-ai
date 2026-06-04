import { app } from 'electron'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'

/**
 * Minimal zero-dependency .env loader for dev. electron-vite does NOT populate process.env in the
 * main process from a .env file (it only exposes prefixed vars via import.meta.env), so OAuth client
 * creds (GMAIL_CLIENT_ID/SECRET, GRAPH_CLIENT_ID) read off process.env need this.
 *
 * - Only runs unpackaged (dev): production builds should never depend on a checked-out .env.
 * - Never overrides a var already set in the real environment — shell exports win over the file.
 * - Reads .env then .env.local (local overrides file), both at the project root (cwd in dev).
 */
export function loadDotEnv(): void {
  if (app.isPackaged) return
  for (const name of ['.env', '.env.local']) {
    const file = join(process.cwd(), name)
    if (!existsSync(file)) continue
    try {
      applyEnvFile(readFileSync(file, 'utf8'))
    } catch {
      // best-effort: a malformed .env shouldn't crash boot
    }
  }
}

function applyEnvFile(contents: string): void {
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    if (!key || key in process.env) continue
    let value = line.slice(eq + 1).trim()
    // Strip a single matching pair of surrounding quotes.
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
  }
}
