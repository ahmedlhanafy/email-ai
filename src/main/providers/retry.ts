import type { Logger } from '../core/logger'

/**
 * Shared retry/backoff wrapper for provider HTTP calls (Gmail googleapis, Graph fetch loops, and the
 * per-message hydration loops). Goals:
 *   - exponential backoff + jitter on transient failures,
 *   - honor a server-provided Retry-After on 429/503,
 *   - cap the number of attempts so we eventually surface a fatal error,
 *   - classify each failure so the sync engine can react: TRANSIENT (retry/back off), AUTH (the
 *     account needs re-sign-in), or FATAL (surface to the user).
 *
 * A throttled mailbox must NOT throw the whole sync into a permanent 'error' state — the engine
 * catches the classified error, backs the account off, and resumes later (see SyncManager).
 */

export type ErrorClass = 'transient' | 'auth' | 'fatal'

/**
 * A classified provider error. `cause` keeps the original error for logging. `retryAfterMs`, when
 * present, is the server-requested delay (Retry-After) so the caller can honor a 429/503 hint even
 * after attempts are exhausted (per-account backoff).
 */
export class ProviderError extends Error {
  constructor(
    readonly classification: ErrorClass,
    message: string,
    readonly status: number | undefined,
    readonly cause: unknown,
    readonly retryAfterMs?: number
  ) {
    super(message)
    this.name = 'ProviderError'
  }

  get isAuth(): boolean {
    return this.classification === 'auth'
  }
  get isTransient(): boolean {
    return this.classification === 'transient'
  }
}

interface HttpishShape {
  code?: number | string
  status?: number
  statusCode?: number
  response?: { status?: number; headers?: Record<string, unknown> }
  headers?: Record<string, unknown>
  message?: string
}

/** Best-effort HTTP status extraction across gaxios (Gmail), the Graph SDK, and plain fetch errors. */
export function httpStatusOf(err: unknown): number | undefined {
  const e = err as HttpishShape | null
  if (!e || typeof e !== 'object') return undefined
  const code = typeof e.code === 'string' ? Number(e.code) : e.code
  return (
    e.response?.status ??
    e.statusCode ??
    e.status ??
    (typeof code === 'number' && Number.isFinite(code) ? code : undefined)
  )
}

/** Parse a Retry-After header (delta-seconds or an HTTP-date) into milliseconds, if present. */
function retryAfterMsOf(err: unknown): number | undefined {
  const e = err as HttpishShape | null
  const headers = e?.response?.headers ?? e?.headers
  if (!headers || typeof headers !== 'object') return undefined
  // Header lookup is case-insensitive across the various clients.
  let raw: unknown
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'retry-after') {
      raw = v
      break
    }
  }
  if (raw === undefined || raw === null) return undefined
  const str = Array.isArray(raw) ? String(raw[0]) : String(raw)
  const seconds = Number(str)
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
  const when = Date.parse(str)
  if (!Number.isNaN(when)) return Math.max(0, when - Date.now())
  return undefined
}

/** Classify a raw provider error into transient / auth / fatal. */
export function classifyError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err
  const status = httpStatusOf(err)
  const retryAfterMs = retryAfterMsOf(err)
  const message = err instanceof Error ? err.message : String(err)

  // Auth: 401/403 and the "not configured" / missing-refresh-token guard errors — the account needs
  // a (re-)sign-in and retrying the same token is pointless.
  if (status === 401 || status === 403 || /not configured|refresh_token|invalid_grant|reauth/i.test(message)) {
    return new ProviderError('auth', message, status, err, retryAfterMs)
  }

  // Transient: throttling (429), server hiccups (5xx), and connection-level errors (no status).
  const isNetwork =
    status === undefined &&
    /econn|etimedout|enetwork|enotfound|socket hang up|network|timeout|fetch failed|eai_again/i.test(
      message
    )
  if (status === 429 || (status !== undefined && status >= 500) || isNetwork) {
    return new ProviderError('transient', message, status, err, retryAfterMs)
  }

  // Everything else (404/410 handled by callers as resync, 400-class as bad request) is fatal here.
  return new ProviderError('fatal', message, status, err, retryAfterMs)
}

export interface RetryOptions {
  /** Total attempts including the first (default 5). */
  attempts?: number
  /** Base backoff in ms; attempt n waits ~ base * 2^(n-1) before jitter (default 1000). */
  baseMs?: number
  /** Upper bound on a single backoff delay (default 30s). */
  capMs?: number
  /** Label used in logs. */
  label?: string
  log?: Logger
  /** Optional injectable sleep (tests use a no-op). */
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Full-jitter exponential backoff: random in [0, base * 2^(n-1)] capped at capMs. */
export function backoffDelay(attempt: number, baseMs: number, capMs: number): number {
  const expo = Math.min(capMs, baseMs * 2 ** (attempt - 1))
  return Math.floor(Math.random() * expo)
}

/**
 * Run `fn`, retrying TRANSIENT failures with capped exponential backoff + jitter (honoring a server
 * Retry-After when present). AUTH and FATAL errors throw immediately (as a ProviderError). After the
 * attempt budget is exhausted the last ProviderError is rethrown so the caller can surface/back off.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const attempts = opts.attempts ?? 5
  const baseMs = opts.baseMs ?? 1000
  const capMs = opts.capMs ?? 30_000
  const sleep = opts.sleep ?? defaultSleep
  const label = opts.label ?? 'provider call'

  let last: ProviderError | null = null
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    } catch (raw) {
      const err = classifyError(raw)
      last = err
      // Only transient errors are worth retrying; auth/fatal surface immediately.
      if (!err.isTransient || attempt >= attempts) throw err
      const delay = err.retryAfterMs ?? backoffDelay(attempt, baseMs, capMs)
      opts.log?.warn(
        `${label} transient failure (attempt ${attempt}/${attempts}, status ${err.status ?? 'n/a'}); retry in ${delay}ms`,
        err.message
      )
      await sleep(delay)
    }
  }
  // Unreachable (loop either returns or throws), but satisfies the type checker.
  throw last ?? new ProviderError('fatal', 'retry exhausted', undefined, null)
}
