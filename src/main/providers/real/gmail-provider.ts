import { createServer, type Server } from 'http'
import { randomBytes } from 'crypto'
import { google, type gmail_v1 } from 'googleapis'
import { OAuth2Client, type Credentials } from 'google-auth-library'
import {
  asProviderMessageId,
  asProviderThreadId,
  type AccountId,
  type ProviderMessageId
} from '@shared/domain/ids'
import type { Attachment, EmailAddress, UnsubscribeInfo } from '@shared/domain/model'
import {
  asCursor,
  type BackfillPage,
  type ChangesResult,
  type MailProvider,
  type NormalizedMessage,
  type ProviderAccountProfile,
  type ProviderChange,
  type ProviderCursor,
  type SendInput
} from '../types'
import type { MailAccountConfig, ProviderDeps } from '../provider-registry'
import type { Logger } from '../../core/logger'
import { htmlToText } from './html-to-text'
import { parseUnsubscribe } from '../../extract/parse-unsubscribe'
import { buildMimeMessage, generateMessageId } from './mime-builder'
import { httpStatusOf, withRetry } from '../retry'
import { ImapIdleListener } from './imap-idle'

/**
 * Real Gmail adapter (Gmail API via googleapis). Implemented but INACTIVE until OAuth credentials
 * are configured and the account is signed in.
 *
 * Auth: OAuth2 offline refresh token stored in SecretStore under `gmail:<accountId>:tokens`.
 * Incremental: Gmail History API (profile.historyId serialized into ProviderCursor).
 * Push: Gmail's real push uses watch() + Pub/Sub which is impractical on desktop; we fall back to
 *       an interval poll that emits a signal — changesSince() remains the source of truth.
 */

const BACKFILL_PAGE_SIZE = 25
const POLL_INTERVAL_MS = 30_000
const USER_ID = 'me'

/**
 * Opt-in flag for IMAP IDLE instant-push. OFF by default because it requires the RESTRICTED
 * `https://mail.google.com/` scope: requesting it forces Google's consent screen to register the
 * scope + allowlist the user as a test user (or pass restricted-scope verification), otherwise Google
 * BLOCKS the consent before redirecting back to the loopback — which breaks sign-in entirely. So we
 * only request the scope (and only start the IMAP listener) when the operator has set up the console
 * and flips GMAIL_IMAP_IDLE=1. When off, sign-in uses the original narrow scopes and the 30s REST
 * poll delivers mail (just not sub-second).
 *
 * Read at CALL TIME, never at module load: loadDotEnv() runs later (in app.whenReady()), so a
 * module-level const would always see undefined and silently disable IMAP even with the flag set.
 */
const imapIdleEnabled = (): boolean => process.env.GMAIL_IMAP_IDLE === '1'

/**
 * OAuth scopes requested at sign-in. The restricted mail.google.com scope is appended only when IMAP
 * IDLE is opted in. Computed per call (not a module const) so it reflects the .env loaded at runtime.
 */
function oauthScopes(): string[] {
  return [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/userinfo.email',
    // Needed for the account's display name — Gmail's users.getProfile returns only the email address,
    // so we read the human name from the OAuth userinfo endpoint (low-sensitivity, no verification).
    'https://www.googleapis.com/auth/userinfo.profile',
    // Full-mailbox scope Gmail REQUIRES for IMAP/XOAUTH2, used only by the IMAP IDLE wake signal (no
    // mail is fetched over IMAP). RESTRICTED scope → requested ONLY when IMAP IDLE is opted in, so it
    // never blocks the consent flow for the default poll-only setup. signIn() uses prompt:'consent',
    // so flipping the flag + re-signing-in picks it up.
    ...(imapIdleEnabled() ? ['https://mail.google.com/'] : [])
  ]
}

/** Gmail system label → well-known folder name. */
const FOLDER_BY_LABEL: Record<string, string> = {
  INBOX: 'inbox',
  SENT: 'sent',
  DRAFT: 'drafts',
  TRASH: 'trash',
  SPAM: 'spam',
  IMPORTANT: 'important',
  STARRED: 'starred'
}

/** Gmail labels we treat as folder placement / system flags rather than user labels. */
const SYSTEM_LABELS = new Set([
  'INBOX',
  'SENT',
  'DRAFT',
  'TRASH',
  'SPAM',
  'UNREAD',
  'STARRED',
  'IMPORTANT',
  'CHAT',
  'CATEGORY_PERSONAL',
  'CATEGORY_SOCIAL',
  'CATEGORY_PROMOTIONS',
  'CATEGORY_UPDATES',
  'CATEGORY_FORUMS'
])

/** Opaque cursor payload. */
interface GmailCursor {
  historyId: string
}

/** Minimal shape we care about from an error thrown by gaxios. */
export class GmailProvider implements MailProvider {
  readonly kind = 'google' as const
  readonly accountId: AccountId

  private readonly log: Logger
  private readonly secretKey: string
  private oauth: OAuth2Client | null = null
  private gmail: gmail_v1.Gmail | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  /** IMAP IDLE wake signal (optimization on top of the poll); null until watch() starts it. */
  private imap: ImapIdleListener | null = null
  /** Resolved real Gmail address for IMAP auth — cfg.email may be a synthetic placeholder. */
  private imapUser: string | null = null
  /**
   * Gmail label id → metadata, fetched from users.labels.list. Gmail tags messages with opaque label
   * IDs (`Label_16`), not names; this map resolves them to the user-facing display name and carries
   * the label `type` so we can keep only real user labels. Lazily loaded, refreshed on each delta.
   */
  private labelMap: Map<string, { name: string; type: string }> | null = null

  constructor(
    private cfg: MailAccountConfig,
    private deps: ProviderDeps
  ) {
    this.accountId = cfg.id
    this.log = deps.logger.child(`gmail:${cfg.id}`)
    this.secretKey = `gmail:${this.accountId}:tokens`
  }

  // ---------------------------------------------------------------------------
  // Auth
  // ---------------------------------------------------------------------------

  private notConfigured(): never {
    throw new Error(
      `Gmail account ${this.cfg.email} is not configured. Add OAuth credentials and sign in (Settings → Accounts).`
    )
  }

  private oauthClient(): OAuth2Client {
    if (this.oauth) return this.oauth
    const clientId = process.env.GMAIL_CLIENT_ID
    const clientSecret = process.env.GMAIL_CLIENT_SECRET
    if (!clientId || !clientSecret) {
      throw new Error(
        'Gmail OAuth client not configured. Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in the environment.'
      )
    }
    this.oauth = new OAuth2Client({ clientId, clientSecret })
    // Persist refreshed tokens back to the secret store.
    this.oauth.on('tokens', (tokens: Credentials) => {
      const current = this.loadStoredTokens()
      const merged: Credentials = { ...current, ...tokens }
      // Gmail only returns a refresh_token on first consent; never clobber a good one.
      if (!merged.refresh_token && current?.refresh_token) {
        merged.refresh_token = current.refresh_token
      }
      this.storeTokens(merged)
    })
    return this.oauth
  }

  private loadStoredTokens(): Credentials | null {
    const raw = this.deps.secrets.get(this.secretKey)
    if (!raw) return null
    try {
      return JSON.parse(raw) as Credentials
    } catch (e) {
      this.log.error('failed to parse stored gmail tokens', e)
      return null
    }
  }

  private storeTokens(tokens: Credentials): void {
    this.deps.secrets.set(this.secretKey, JSON.stringify(tokens))
  }

  /** Returns an authorized gmail client, refreshing the access token via the stored refresh token. */
  private async client(): Promise<gmail_v1.Gmail> {
    if (this.gmail) return this.gmail
    const tokens = this.loadStoredTokens()
    if (!tokens || !tokens.refresh_token) this.notConfigured()
    const auth = this.oauthClient()
    auth.setCredentials(tokens)
    this.gmail = google.gmail({ version: 'v1', auth })
    return this.gmail
  }

  /**
   * Interactive loopback OAuth flow. Opens the consent URL, captures the auth code on a localhost
   * redirect, exchanges it for tokens (with a refresh_token), and persists them. This is the only
   * method that requires live OAuth client creds and human interaction.
   */
  async signIn(): Promise<ProviderAccountProfile> {
    const auth = this.oauthClient()
    const { server, redirectUri, codePromise } = await this.startLoopbackServer()
    try {
      const state = randomBytes(16).toString('hex')
      const authUrl = auth.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: oauthScopes(),
        redirect_uri: redirectUri,
        state
      })
      this.log.info(`open this URL to authorize Gmail access:\n${authUrl}`)
      // Best-effort: open in the default browser if Electron's shell is available.
      try {
        const { shell } = await import('electron')
        await shell.openExternal(authUrl)
      } catch {
        // headless / non-electron context — the logged URL is the fallback.
      }
      const { code, state: returnedState } = await codePromise
      if (returnedState !== state) throw new Error('OAuth state mismatch (possible CSRF)')
      const { tokens } = await auth.getToken({ code, redirect_uri: redirectUri })
      if (!tokens.refresh_token) {
        throw new Error('Gmail did not return a refresh_token; revoke prior access and retry consent.')
      }
      auth.setCredentials(tokens)
      this.storeTokens(tokens)
      this.gmail = google.gmail({ version: 'v1', auth })
      // Drop any cached gmail client built on the old token, and revive an IMAP listener that
      // auth-blocked itself on the dead token (no-op on first sign-in: watch() hasn't run yet).
      this.imapUser = null
      this.imap?.retryNow()
    } finally {
      server.close()
    }
    return this.connect()
  }

  private startLoopbackServer(): Promise<{
    server: Server
    redirectUri: string
    codePromise: Promise<{ code: string; state: string | null }>
  }> {
    return new Promise((resolve, reject) => {
      let resolveCode!: (v: { code: string; state: string | null }) => void
      let rejectCode!: (e: Error) => void
      const codePromise = new Promise<{ code: string; state: string | null }>((res, rej) => {
        resolveCode = res
        rejectCode = rej
      })
      const server = createServer((req, res) => {
        try {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1')
          const code = url.searchParams.get('code')
          const error = url.searchParams.get('error')
          const state = url.searchParams.get('state')
          res.writeHead(200, { 'Content-Type': 'text/html' })
          res.end('<html><body>Authentication complete. You can close this window.</body></html>')
          if (error) rejectCode(new Error(`OAuth error: ${error}`))
          else if (code) resolveCode({ code, state })
          else rejectCode(new Error('OAuth redirect missing code'))
        } catch (e) {
          rejectCode(e instanceof Error ? e : new Error(String(e)))
        }
      })
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        if (!addr || typeof addr === 'string') {
          server.close()
          reject(new Error('failed to bind loopback OAuth server'))
          return
        }
        resolve({
          server,
          redirectUri: `http://127.0.0.1:${addr.port}`,
          codePromise
        })
      })
    })
  }

  // ---------------------------------------------------------------------------
  // MailProvider
  // ---------------------------------------------------------------------------

  async connect(): Promise<ProviderAccountProfile> {
    const gmail = await this.client()
    const { data } = await this.run('getProfile', () => gmail.users.getProfile({ userId: USER_ID }))
    const email = data.emailAddress ?? this.cfg.email
    return {
      email,
      displayName: await this.resolveDisplayName(email),
      // Gmail's getProfile only yields the primary address; never echo cfg.aliases here — for a
      // freshly-added account that's the synthetic `google-<id>@gmail.com` placeholder.
      aliases: this.dedupe([email])
    }
  }

  /**
   * Resolve a human display name. Gmail's getProfile carries no name, so read it from the OAuth
   * userinfo endpoint (requires the userinfo.profile scope). Falls back to a title-cased email local
   * part if userinfo is unavailable (older token granted before the scope, or the call fails) — never
   * to cfg.displayName, which is the synthetic placeholder for a new account.
   */
  private async resolveDisplayName(email: string): Promise<string> {
    try {
      const auth = this.oauthClient()
      const oauth2 = google.oauth2({ version: 'v2', auth })
      const { data } = await this.run('userinfo.get', () => oauth2.userinfo.get())
      const name = data.name?.trim()
      if (name) return name
    } catch (e) {
      this.log.warn('userinfo name unavailable; deriving display name from email', e)
    }
    return nameFromEmail(email)
  }

  async backfill(pageToken: string | null): Promise<BackfillPage> {
    const gmail = await this.client()
    // Load the label name map once so normalize() can resolve label IDs → display names.
    await this.ensureLabelMap()

    // Capture the delta anchor at the START of backfill so changesSince picks up everything that
    // happened during the (possibly long) backfill.
    let anchorHistoryId: string | null = null
    if (!pageToken) {
      const profile = await this.run('getProfile', () => gmail.users.getProfile({ userId: USER_ID }))
      anchorHistoryId = profile.data.historyId ?? null
    }

    const list = await this.run('messages.list', () =>
      gmail.users.messages.list({
        userId: USER_ID,
        maxResults: BACKFILL_PAGE_SIZE,
        pageToken: pageToken ?? undefined
      })
    )
    const refs = list.data.messages ?? []
    const nextPageToken = list.data.nextPageToken ?? null

    const messages: NormalizedMessage[] = []
    for (const ref of refs) {
      if (!ref.id) continue
      const full = await this.run('messages.get', () =>
        gmail.users.messages.get({
          userId: USER_ID,
          id: ref.id as string,
          format: 'full'
        })
      )
      messages.push(this.normalize(full.data))
    }

    // Emit the delta anchor as EARLY as possible. On the first page we captured the historyId BEFORE
    // listing, so return it now — the sync engine persists it immediately and can switch to incremental
    // even if this (possibly huge) backfill is interrupted before the final page. For a resumed walk
    // (no start anchor in this call) we still backstop the final page with the current historyId so the
    // cursor is never left empty.
    let cursor: ProviderCursor | null = null
    if (anchorHistoryId) {
      cursor = this.encodeCursor({ historyId: anchorHistoryId })
    } else if (nextPageToken === null) {
      const historyId =
        (await this.run('getProfile', () => gmail.users.getProfile({ userId: USER_ID }))).data
          .historyId ?? null
      if (historyId) cursor = this.encodeCursor({ historyId })
    }

    return { messages, nextPageToken, cursor }
  }

  async changesSince(cursor: ProviderCursor): Promise<ChangesResult> {
    const gmail = await this.client()
    const start = this.decodeCursor(cursor)
    // Refresh the label map: renames/new labels show up in this delta, so re-read before normalizing.
    await this.ensureLabelMap(true)

    const upserts = new Map<string, ProviderChange>()
    const deletes = new Map<string, ProviderChange>()
    const touched = new Set<string>()
    let latestHistoryId = start.historyId
    let pageToken: string | undefined

    try {
      do {
        const resp = await this.run('history.list', () =>
          gmail.users.history.list({
            userId: USER_ID,
            startHistoryId: start.historyId,
            pageToken,
            historyTypes: ['messageAdded', 'messageDeleted', 'labelAdded', 'labelRemoved']
          })
        )
        const data = resp.data
        if (data.historyId) latestHistoryId = data.historyId

        for (const h of data.history ?? []) {
          for (const added of h.messagesAdded ?? []) {
            const id = added.message?.id
            if (id) touched.add(id)
          }
          for (const la of h.labelsAdded ?? []) {
            const id = la.message?.id
            if (id) touched.add(id)
          }
          for (const lr of h.labelsRemoved ?? []) {
            const id = lr.message?.id
            if (id) touched.add(id)
          }
          for (const del of h.messagesDeleted ?? []) {
            const id = del.message?.id
            if (id) {
              deletes.set(id, { kind: 'delete', providerId: asProviderMessageId(id) })
              touched.delete(id)
            }
          }
        }

        pageToken = data.nextPageToken ?? undefined
      } while (pageToken)
    } catch (err) {
      const status = httpStatusOf(err)
      // 404/410 → the startHistoryId is too old / invalid. Caller must drop cursor and re-backfill.
      if (status === 404 || status === 410) {
        this.log.warn('history token expired; resync required')
        return { changes: [], cursor: this.encodeCursor({ historyId: start.historyId }), resyncRequired: true }
      }
      throw err
    }

    // Hydrate every touched (added or relabeled) message that wasn't deleted.
    for (const id of touched) {
      if (deletes.has(id)) continue
      try {
        const full = await this.run('messages.get', () =>
          gmail.users.messages.get({ userId: USER_ID, id, format: 'full' })
        )
        upserts.set(id, { kind: 'upsert', message: this.normalize(full.data) })
      } catch (err) {
        const status = httpStatusOf(err)
        // Message vanished between history scan and fetch → treat as delete.
        if (status === 404) {
          deletes.set(id, { kind: 'delete', providerId: asProviderMessageId(id) })
        } else {
          throw err
        }
      }
    }

    const changes: ProviderChange[] = [...upserts.values(), ...deletes.values()]
    return { changes, cursor: this.encodeCursor({ historyId: latestHistoryId }) }
  }

  watch(onSignal: () => void): () => void {
    // Signal-only desktop poll. We never fetch here; the sync engine reacts by calling changesSince.
    // This poll is the CORRECTNESS guarantee and stays at 30s regardless of IMAP.
    this.pollTimer = setInterval(() => {
      try {
        onSignal()
      } catch (e) {
        this.log.error('watch onSignal threw', e)
      }
    }, POLL_INTERVAL_MS)

    // OPTIMIZATION (opt-in via GMAIL_IMAP_IDLE=1): layer IMAP IDLE push on top of the poll so new mail
    // feels instant. On any IDLE 'exists' it calls the SAME onSignal() the poll uses → a normal
    // changesSince() sync. Pure best-effort: if IMAP can't connect it fails-soft to the poll and never
    // throws here. Skipped entirely when the flag is off (the default), so we never request the
    // restricted scope that would block the consent flow.
    if (imapIdleEnabled()) {
      this.imap = new ImapIdleListener({
        auth: () => this.imapAuth(),
        onSignal,
        log: this.log.child('imap')
      })
      this.imap.start()
    }

    return () => {
      if (this.pollTimer) clearInterval(this.pollTimer)
      this.pollTimer = null
      this.imap?.stop()
      this.imap = null
    }
  }

  /**
   * Produce credentials for the IMAP IDLE listener: the REAL Gmail address (cfg.email may be a
   * synthetic `google-<id>@gmail.com` placeholder) plus a FRESH OAuth access token. Called on every
   * (re)connect because access tokens expire ~1h; the OAuth2Client auto-refreshes via the stored
   * refresh_token, and the 'tokens' listener (oauthClient) persists the refreshed token.
   */
  private async imapAuth(): Promise<{ user: string; accessToken: string }> {
    // Resolve and cache the real address once. Only cache a REAL resolved address — if getProfile
    // yields no emailAddress, fall back to the cfg.email placeholder for this call WITHOUT caching,
    // so a later call can retry resolution rather than pinning the placeholder forever.
    if (!this.imapUser) {
      const gmail = await this.client()
      const { data } = await this.run('getProfile', () =>
        gmail.users.getProfile({ userId: USER_ID })
      )
      if (data.emailAddress) this.imapUser = data.emailAddress
      else return { user: this.cfg.email, accessToken: await this.freshAccessToken() }
    }
    return { user: this.imapUser, accessToken: await this.freshAccessToken() }
  }

  /** Mint a fresh OAuth access token (auto-refreshed from the stored refresh_token). */
  private async freshAccessToken(): Promise<string> {
    const auth = this.oauthClient()
    auth.setCredentials(this.loadStoredTokens() ?? {})
    const { token } = await auth.getAccessToken()
    if (!token) throw new Error('no access token')
    return token
  }

  // ---------------------------------------------------------------------------
  // Write-back
  // ---------------------------------------------------------------------------

  async setFlags(
    providerId: ProviderMessageId,
    flags: { isRead?: boolean; isStarred?: boolean }
  ): Promise<void> {
    const addLabelIds: string[] = []
    const removeLabelIds: string[] = []
    if (flags.isRead !== undefined) {
      // Gmail models "unread" via the UNREAD label.
      if (flags.isRead) removeLabelIds.push('UNREAD')
      else addLabelIds.push('UNREAD')
    }
    if (flags.isStarred !== undefined) {
      if (flags.isStarred) addLabelIds.push('STARRED')
      else removeLabelIds.push('STARRED')
    }
    if (addLabelIds.length === 0 && removeLabelIds.length === 0) return
    await this.modify(providerId, addLabelIds, removeLabelIds)
  }

  async modifyLabels(providerId: ProviderMessageId, add: string[], remove: string[]): Promise<void> {
    if (add.length === 0 && remove.length === 0) return
    await this.modify(providerId, add, remove)
  }

  async move(providerId: ProviderMessageId, folder: string): Promise<void> {
    // Gmail has no Archive folder/label — archiving is simply removing the INBOX placement label,
    // leaving the message in "All Mail". Route the well-known 'archive' verb accordingly.
    if (folder.trim().toLowerCase() === 'archive') {
      await this.modify(providerId, [], ['INBOX'])
      return
    }
    const label = this.folderToLabel(folder)
    // Moving in Gmail = swapping the placement label. Remove the other mutually-exclusive
    // placements so the message lands in exactly one folder.
    const placements = ['INBOX', 'SENT', 'TRASH', 'SPAM', 'DRAFT']
    const remove = placements.filter((p) => p !== label)
    await this.modify(providerId, [label], remove)
  }

  async trash(providerId: ProviderMessageId): Promise<void> {
    const gmail = await this.client()
    await this.run('messages.trash', () =>
      gmail.users.messages.trash({ userId: USER_ID, id: providerId as string })
    )
  }

  async deletePermanently(providerId: ProviderMessageId): Promise<void> {
    const gmail = await this.client()
    await this.run('messages.delete', () =>
      gmail.users.messages.delete({ userId: USER_ID, id: providerId as string })
    )
  }

  async send(input: SendInput): Promise<void> {
    const gmail = await this.client()
    const raw = this.buildRawMessage(input)
    let threadId: string | undefined
    if (input.inReplyToThreadId) threadId = input.inReplyToThreadId as string
    await this.run('messages.send', () =>
      gmail.users.messages.send({
        userId: USER_ID,
        requestBody: { raw, threadId }
      })
    )
  }

  // ---- drafts (synced to the provider) ----

  async createDraft(input: SendInput): Promise<{ providerDraftId: string }> {
    const gmail = await this.client()
    const raw = this.buildRawMessage(input)
    const threadId = input.inReplyToThreadId ? (input.inReplyToThreadId as string) : undefined
    const resp = await this.run('drafts.create', () =>
      gmail.users.drafts.create({
        userId: USER_ID,
        requestBody: { message: { raw, threadId } }
      })
    )
    const id = resp.data.id
    if (!id) throw new Error('Gmail drafts.create did not return a draft id')
    return { providerDraftId: id }
  }

  async updateDraft(providerDraftId: string, input: SendInput): Promise<void> {
    const gmail = await this.client()
    const raw = this.buildRawMessage(input)
    const threadId = input.inReplyToThreadId ? (input.inReplyToThreadId as string) : undefined
    await this.run('drafts.update', () =>
      gmail.users.drafts.update({
        userId: USER_ID,
        id: providerDraftId,
        requestBody: { message: { raw, threadId } }
      })
    )
  }

  async deleteDraft(providerDraftId: string): Promise<void> {
    const gmail = await this.client()
    await this.run('drafts.delete', () =>
      gmail.users.drafts.delete({ userId: USER_ID, id: providerDraftId })
    )
  }

  async sendDraft(providerDraftId: string): Promise<void> {
    const gmail = await this.client()
    await this.run('drafts.send', () =>
      gmail.users.drafts.send({
        userId: USER_ID,
        requestBody: { id: providerDraftId }
      })
    )
  }

  async getAttachment(
    providerId: ProviderMessageId,
    attachmentId: string
  ): Promise<{ filename: string; mimeType: string; data: string }> {
    const gmail = await this.client()
    // Gmail returns attachment bytes as base64url; the message metadata carries filename/mimeType.
    const [att, full] = await Promise.all([
      this.run('attachments.get', () =>
        gmail.users.messages.attachments.get({
          userId: USER_ID,
          messageId: providerId as string,
          id: attachmentId
        })
      ),
      this.run('messages.get', () =>
        gmail.users.messages.get({ userId: USER_ID, id: providerId as string, format: 'full' })
      )
    ])
    const meta = this.extractAttachments(full.data.payload).find((a) => a.id === attachmentId)
    const data = att.data.data ?? ''
    // Re-encode base64url → standard base64 to satisfy the contract.
    const base64 = Buffer.from(data, 'base64url').toString('base64')
    return {
      filename: meta?.filename ?? attachmentId,
      mimeType: meta?.mimeType ?? 'application/octet-stream',
      data: base64
    }
  }

  async getUnsubscribe(providerId: ProviderMessageId): Promise<UnsubscribeInfo | undefined> {
    const gmail = await this.client()
    // Lightweight: fetch ONLY the two unsubscribe headers (format:'metadata'), not the full payload.
    const res = await this.run('messages.get', () =>
      gmail.users.messages.get({
        userId: USER_ID,
        id: providerId as string,
        format: 'metadata',
        metadataHeaders: ['List-Unsubscribe', 'List-Unsubscribe-Post']
      })
    )
    const headers = res.data.payload?.headers ?? []
    return parseUnsubscribe(
      this.header(headers, 'List-Unsubscribe'),
      this.header(headers, 'List-Unsubscribe-Post')
    )
  }

  dispose(): void {
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = null
    this.imap?.stop()
    this.imap = null
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  /**
   * Wrap a single Gmail API call in the shared retry/backoff helper: transient failures (429/5xx/
   * network) are retried with jittered backoff honoring Retry-After; auth/fatal errors surface as a
   * classified ProviderError (its `.status` still feeds the 404/410 resync checks above).
   */
  private run<T>(label: string, fn: () => Promise<T>): Promise<T> {
    return withRetry(fn, { label: `gmail.${label}`, log: this.log })
  }

  private async modify(
    providerId: ProviderMessageId,
    addLabelIds: string[],
    removeLabelIds: string[]
  ): Promise<void> {
    const gmail = await this.client()
    await this.run('messages.modify', () =>
      gmail.users.messages.modify({
        userId: USER_ID,
        id: providerId as string,
        requestBody: { addLabelIds, removeLabelIds }
      })
    )
  }

  private encodeCursor(c: GmailCursor): ProviderCursor {
    return asCursor(JSON.stringify(c))
  }

  private decodeCursor(cursor: ProviderCursor): GmailCursor {
    const parsed = JSON.parse(cursor as string) as GmailCursor
    if (!parsed.historyId) throw new Error('invalid Gmail cursor: missing historyId')
    return parsed
  }

  private folderToLabel(folder: string): string {
    const lower = folder.toLowerCase()
    const found = Object.entries(FOLDER_BY_LABEL).find(([, well]) => well === lower)
    return found ? found[0] : folder
  }

  private dedupe(values: string[]): string[] {
    return [...new Set(values.map((v) => v.toLowerCase()))]
  }

  // ---- normalization ----

  private normalize(msg: gmail_v1.Schema$Message): NormalizedMessage {
    const labelIds = msg.labelIds ?? []
    const headers = msg.payload?.headers ?? []

    const from = this.parseAddressList(this.header(headers, 'From'))[0] ?? {
      email: '',
      name: undefined
    }
    const to = this.parseAddressList(this.header(headers, 'To'))
    const cc = this.parseAddressList(this.header(headers, 'Cc'))
    const subject = this.header(headers, 'Subject') ?? ''
    const internetMessageId = this.header(headers, 'Message-ID') ?? this.header(headers, 'Message-Id')

    const { bodyText, bodyHtml } = this.extractBodies(msg.payload)
    const attachments = this.extractAttachments(msg.payload)

    const listUnsub = this.header(headers, 'List-Unsubscribe')
    const listUnsubPost = this.header(headers, 'List-Unsubscribe-Post')
    const unsubscribe = parseUnsubscribe(listUnsub, listUnsubPost)

    const date = this.resolveDate(msg, headers)

    return {
      providerId: asProviderMessageId(msg.id ?? ''),
      providerThreadId: asProviderThreadId(msg.threadId ?? msg.id ?? ''),
      internetMessageId: internetMessageId ?? null,
      from,
      to,
      cc,
      subject,
      snippet: this.decodeEntities(msg.snippet ?? ''),
      bodyText,
      bodyHtml,
      date,
      isRead: !labelIds.includes('UNREAD'),
      isStarred: labelIds.includes('STARRED'),
      folder: this.resolveFolder(labelIds),
      extraFolders: this.extraFolders(labelIds),
      labels: this.userLabels(labelIds),
      attachments,
      ...(unsubscribe ? { unsubscribe } : {})
    }
  }

  /**
   * Secondary placements beyond the primary folder. Gmail labels are a set, not a single folder: a
   * message you send to yourself carries BOTH SENT and INBOX, and resolveFolder collapses that to the
   * higher-precedence 'sent'. Without surfacing the second placement the message would never appear in
   * the inbox. So whenever INBOX is present but isn't the primary folder, add 'inbox' as an extra
   * placement — letting storage file the message in both Sent and Inbox, matching Gmail's own UI.
   */
  private extraFolders(labelIds: string[]): string[] {
    if (labelIds.includes('INBOX') && this.resolveFolder(labelIds) !== 'inbox') return ['inbox']
    return []
  }

  private resolveDate(msg: gmail_v1.Schema$Message, headers: gmail_v1.Schema$MessagePartHeader[]): number {
    if (msg.internalDate) {
      const n = Number(msg.internalDate)
      if (Number.isFinite(n)) return n
    }
    const dateHeader = this.header(headers, 'Date')
    if (dateHeader) {
      const t = Date.parse(dateHeader)
      if (!Number.isNaN(t)) return t
    }
    return Date.now()
  }

  /**
   * Map Gmail's system labels to a single well-known folder using canonical precedence. Gmail has no
   * Archive label: an archived message is simply one with NO INBOX label that isn't in another system
   * folder (Trash/Spam/Draft/Sent). Resolving such a message to 'archive' (rather than defaulting to
   * 'inbox') is what lets the inbound delta echo match the folderFingerprint our archive write-back
   * recorded — without it an archived thread transiently re-appears in the inbox on the next sync.
   */
  private resolveFolder(labelIds: string[]): string {
    const labels = new Set(labelIds)
    // Mutually-exclusive system placements, in precedence order.
    if (labels.has('TRASH')) return 'trash'
    if (labels.has('SPAM')) return 'spam'
    if (labels.has('DRAFT')) return 'drafts'
    if (labels.has('SENT')) return 'sent'
    if (labels.has('INBOX')) return 'inbox'
    // No system placement label → Gmail's archived state ("All Mail" only).
    return 'archive'
  }

  /**
   * Fetch (or refresh) the account's label id → metadata map from users.labels.list. Backfill loads
   * it once; changesSince refreshes it (label renames/creations surface there). Fail-soft: on error we
   * keep any prior map so a transient hiccup never wipes label names — and never throws into the sync.
   */
  private async ensureLabelMap(refresh = false): Promise<void> {
    if (this.labelMap && !refresh) return
    try {
      const gmail = await this.client()
      const { data } = await this.run('labels.list', () =>
        gmail.users.labels.list({ userId: USER_ID })
      )
      const map = new Map<string, { name: string; type: string }>()
      for (const l of data.labels ?? []) {
        if (l.id) map.set(l.id, { name: l.name ?? l.id, type: l.type ?? 'user' })
      }
      this.labelMap = map
    } catch (e) {
      this.log.warn('failed to load Gmail label map; keeping prior label names', e)
      if (!this.labelMap) this.labelMap = new Map()
    }
  }

  /**
   * Resolve a message's label IDs to user-facing label names. Gmail tags messages with opaque IDs
   * (`Label_16`) and system flags (`UNREAD`, `YELLOW_STAR`, …); we surface ONLY real user-created
   * labels (type 'user'), mapped to their display name. System flags and unknown IDs are dropped so
   * raw Gmail internals never leak into the sidebar.
   */
  private userLabels(labelIds: string[]): string[] {
    const out: string[] = []
    for (const id of labelIds) {
      if (SYSTEM_LABELS.has(id)) continue
      const meta = this.labelMap?.get(id)
      if (meta && meta.type === 'user') out.push(meta.name)
    }
    return out
  }

  private header(headers: gmail_v1.Schema$MessagePartHeader[], name: string): string | null {
    const lower = name.toLowerCase()
    const h = headers.find((x) => (x.name ?? '').toLowerCase() === lower)
    return h?.value ?? null
  }

  /** Recursively walk the MIME tree collecting the first text/plain and text/html bodies. */
  private extractBodies(part: gmail_v1.Schema$MessagePart | undefined): {
    bodyText: string
    bodyHtml: string | null
  } {
    let bodyText = ''
    let bodyHtml: string | null = null

    const walk = (p: gmail_v1.Schema$MessagePart | undefined): void => {
      if (!p) return
      const mime = (p.mimeType ?? '').toLowerCase()
      const isAttachment = Boolean(p.body?.attachmentId) || Boolean(p.filename)
      if (!isAttachment && p.body?.data) {
        const decoded = this.decodeBody(p.body.data)
        if (mime === 'text/plain' && !bodyText) bodyText = decoded
        else if (mime === 'text/html' && bodyHtml === null) bodyHtml = decoded
      }
      for (const child of p.parts ?? []) walk(child)
    }

    walk(part)

    // If we only have HTML, derive a rough text fallback so bodyText is never empty for HTML mail.
    if (!bodyText && bodyHtml) bodyText = htmlToText(bodyHtml)
    return { bodyText, bodyHtml }
  }

  private extractAttachments(part: gmail_v1.Schema$MessagePart | undefined): Attachment[] {
    const out: Attachment[] = []
    const walk = (p: gmail_v1.Schema$MessagePart | undefined): void => {
      if (!p) return
      if (p.body?.attachmentId && p.filename) {
        out.push({
          id: p.body.attachmentId,
          filename: p.filename,
          mimeType: p.mimeType ?? 'application/octet-stream',
          size: p.body.size ?? 0
        })
      }
      for (const child of p.parts ?? []) walk(child)
    }
    walk(part)
    return out
  }

  private decodeBody(data: string): string {
    // Gmail returns base64url.
    return Buffer.from(data, 'base64url').toString('utf8')
  }

  private decodeEntities(s: string): string {
    return s
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
  }

  /** Parse an RFC 5322 address list header into EmailAddress[]. */
  private parseAddressList(value: string | null): EmailAddress[] {
    if (!value) return []
    const out: EmailAddress[] = []
    for (const part of this.splitAddresses(value)) {
      const trimmed = part.trim()
      if (!trimmed) continue
      const angle = trimmed.match(/^(.*)<([^>]+)>\s*$/)
      if (angle) {
        const name = angle[1].trim().replace(/^"|"$/g, '').trim()
        out.push({ name: name || undefined, email: angle[2].trim() })
      } else {
        out.push({ email: trimmed.replace(/^"|"$/g, '') })
      }
    }
    return out
  }

  /** Split on commas that are not inside quotes. */
  private splitAddresses(value: string): string[] {
    const parts: string[] = []
    let current = ''
    let inQuotes = false
    for (const ch of value) {
      if (ch === '"') inQuotes = !inQuotes
      if (ch === ',' && !inQuotes) {
        parts.push(current)
        current = ''
      } else {
        current += ch
      }
    }
    if (current) parts.push(current)
    return parts
  }

  /** Build the RFC822 message and base64url-encode it for users.messages/drafts. */
  private buildRawMessage(input: SendInput): string {
    const fromEmail = input.from ?? this.cfg.email
    const from: EmailAddress =
      fromEmail === this.cfg.email
        ? { name: this.cfg.displayName, email: fromEmail }
        : { email: fromEmail }
    const domain = fromEmail.split('@')[1] || 'localhost'
    const rfc822 = buildMimeMessage(input, {
      from,
      messageId: generateMessageId(domain)
    })
    return Buffer.from(rfc822, 'utf8').toString('base64url')
  }
}

/** Derive a readable name from an email local part: "ahmed.elhanafy95" -> "Ahmed Elhanafy95". */
function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? email
  const words = local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
  return words.join(' ') || email
}
