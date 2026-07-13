import { ImapFlow } from 'imapflow'
import type { Logger } from '../../core/logger'
import { classifyError } from '../retry'

/** Fresh credentials, fetched on every (re)connect — Gmail OAuth access tokens expire ~1h. */
interface ImapAuth {
  user: string
  accessToken: string
}

interface ImapIdleListenerOptions {
  /** Resolves the real Gmail address + a fresh access token. Called on every (re)connect. */
  auth: () => Promise<ImapAuth>
  /** Fired on any mailbox change ('exists'). Wired to the same sync trigger the poll uses. */
  onSignal: () => void
  log: Logger
}

// Break + restart IDLE well under Gmail's ~29-min idle drop so we're never stranded on a dead socket.
const MAX_IDLE_TIME_MS = 270_000
// Reconnect backoff: base 5s, doubling, capped at 5min, with jitter.
const BACKOFF_BASE_MS = 5_000
const BACKOFF_CAP_MS = 300_000

/**
 * IMAP IDLE push for Gmail — a WAKE SIGNAL ONLY, layered on top of the existing 30s REST poll.
 *
 * On any IDLE 'exists' notification we call onSignal() (the same callback the poll calls), which
 * triggers a normal REST changesSince() sync. We never fetch mail over IMAP; the poll + changesSince
 * remain the single source of truth.
 *
 * GRACEFUL DEGRADATION: this is a pure optimization. It NEVER throws into the app, NEVER toasts, and
 * NEVER blocks startup. If IMAP can't connect (e.g. an existing user hasn't re-consented to the
 * https://mail.google.com/ scope yet, network down, server hiccup), it logs at warn/debug and the app
 * silently relies on the unchanged 30s poll for correctness. Every public method and event handler is
 * defensively wrapped so nothing escapes this class.
 */
export class ImapIdleListener {
  private readonly auth: () => Promise<ImapAuth>
  private readonly onSignal: () => void
  private readonly log: Logger

  private started = false
  private stopped = false
  /** The single active client. Never run two concurrently. */
  private client: ImapFlow | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private failures = 0
  /** Guards 'error'/'close' from double-scheduling a reconnect for the same dead connection. */
  private reconnectQueued = false
  /**
   * Set when a connect attempt failed with an AUTH-class error (e.g. invalid_grant — the account's
   * token is dead). Retrying the same dead token is futile, so we STOP the reconnect loop instead of
   * hammering Gmail every few minutes. Cleared (and the loop revived) by retryNow() after a re-sign-in
   * mints a fresh token. While set, the 30s REST poll is failing for the SAME reason — so this is NOT
   * graceful degradation; the account needs the user to reconnect.
   */
  private authBlocked = false

  constructor(opts: ImapIdleListenerOptions) {
    this.auth = opts.auth
    this.onSignal = opts.onSignal
    this.log = opts.log
  }

  /**
   * Idempotent while running; restartable after stop(). A fresh start() resets backoff/failure state
   * so a stop()->start() cycle reconnects from the base delay rather than inheriting stale backoff.
   */
  start(): void {
    if (this.started) return
    this.started = true
    this.stopped = false
    // Fresh start owns a fresh backoff cycle — never inherit failures from a prior run.
    this.failures = 0
    this.authBlocked = false
    // Fire-and-forget — must not block watch(). connect() is fully self-contained in try/catch.
    void this.connect()
  }

  /** Stop permanently (until a later start()): no further reconnects, best-effort close the client. */
  stop(): void {
    this.stopped = true
    // Allow a subsequent start() to actually restart the connect loop.
    this.started = false
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.reconnectQueued = false
    const client = this.client
    this.client = null
    if (client) {
      try {
        // Detach handlers first so a late 'error'/'close' from this dead socket can't mutate state.
        client.removeAllListeners()
        // close() is synchronous and forceful — safe even mid-connect.
        client.close()
      } catch {
        // best-effort teardown — a failed close must never throw out of stop().
      }
    }
  }

  /** Connect, open INBOX (which auto-enters IDLE), and wire change/error handlers. */
  private async connect(): Promise<void> {
    if (this.stopped) return
    // A fresh attempt owns a fresh reconnect cycle.
    this.reconnectQueued = false
    let client: ImapFlow | null = null
    try {
      const { user, accessToken } = await this.auth()
      if (this.stopped) return

      client = new ImapFlow({
        host: 'imap.gmail.com',
        port: 993,
        secure: true,
        auth: { user, accessToken },
        // Don't spam our logs with imapflow's own protocol chatter.
        logger: false,
        // Break + restart IDLE every ~4.5min so Gmail's idle drop never strands us.
        maxIdleTime: MAX_IDLE_TIME_MS
      })
      this.client = client

      // ANY 'exists' (message count change) means "something changed" — signal a sync. changesSince
      // dedupes, so a spurious signal is harmless. Never let the handler throw.
      client.on('exists', () => {
        try {
          this.onSignal()
        } catch (e) {
          this.log.warn('imap idle onSignal threw', e)
        }
      })
      // A dead/closed connection (that we didn't intentionally stop) → reconnect with backoff.
      client.on('error', (err) => {
        this.log.debug('imap idle connection error', err)
        this.scheduleReconnect()
      })
      client.on('close', () => {
        // A close we caused via stop() must NOT trigger a reconnect.
        if (this.stopped) return
        this.log.debug('imap idle connection closed')
        this.scheduleReconnect()
      })

      await client.connect()
      // mailboxOpen auto-enters IDLE (disableAutoIdle defaults false).
      await client.mailboxOpen('INBOX')
      if (this.stopped) {
        // Stopped while connecting — tear down the client we just opened.
        try {
          client.removeAllListeners()
          client.close()
        } catch {
          // best-effort
        }
        this.client = null
        return
      }
      this.failures = 0
      this.log.info('imap idle connected')
    } catch (err) {
      if (client) {
        try {
          // Detach so a late event from this abandoned socket can't re-enter the reconnect loop.
          client.removeAllListeners()
          client.close()
        } catch {
          // best-effort
        }
      }
      if (this.client === client) this.client = null

      // AUTH failures (dead/revoked/expired token, e.g. invalid_grant) won't fix themselves — retrying
      // the same token just hammers Gmail and the "relying on poll" reassurance is FALSE (the REST poll
      // uses the same token and is failing too). Stop the reconnect loop; retryNow() revives it after a
      // re-sign-in. The SyncManager separately surfaces the re-auth prompt to the user.
      if (classifyError(err).isAuth) {
        this.authBlocked = true
        this.log.warn(
          'imap idle auth rejected (token invalid); stopping reconnects until re-sign-in — the 30s poll is failing for the same reason',
          err
        )
        return
      }

      // Transient (network/server) failure: warn, fall back to the still-healthy poll, retry with backoff.
      this.log.warn('imap idle connect failed; relying on poll', err)
      this.scheduleReconnect()
    }
  }

  /**
   * Revive the listener after a re-sign-in minted a fresh token. No-op unless we're currently
   * auth-blocked (a healthy or transiently-retrying listener needs no nudge). Resets backoff and
   * reconnects immediately so push resumes without waiting for a poll cycle.
   */
  retryNow(): void {
    if (this.stopped || !this.started || !this.authBlocked) return
    this.authBlocked = false
    this.failures = 0
    void this.connect()
  }

  /** Single timer, exponential backoff with jitter, capped. No-op once stopped. */
  private scheduleReconnect(): void {
    if (this.stopped) return
    // Coalesce the 'error' + 'close' pair (and any redundant callers) into one pending reconnect.
    if (this.reconnectQueued || this.reconnectTimer) return
    this.reconnectQueued = true

    // Tear down the dead client before we sleep so we never hold two concurrently.
    const dead = this.client
    this.client = null
    if (dead) {
      try {
        // Detach handlers so a late async 'error'/'close' from this dead socket can't fire
        // scheduleReconnect() again after a healthy client is already in place.
        dead.removeAllListeners()
        dead.close()
      } catch {
        // best-effort
      }
    }

    const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** this.failures)
    const delay = exp / 2 + Math.random() * (exp / 2) // jitter within [exp/2, exp]
    this.failures += 1
    this.log.debug(`imap idle reconnect in ${Math.round(delay)}ms`)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.reconnectQueued = false
      void this.connect()
    }, delay)
  }
}
