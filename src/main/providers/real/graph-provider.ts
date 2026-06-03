import { createServer } from 'http'
import { URL } from 'url'
import { shell } from 'electron'
import { Client } from '@microsoft/microsoft-graph-client'
import type { AuthenticationProvider } from '@microsoft/microsoft-graph-client'
import {
  PublicClientApplication,
  CryptoProvider,
  type AccountInfo,
  type AuthenticationResult
} from '@azure/msal-node'
import {
  asProviderMessageId,
  asProviderThreadId,
  type AccountId,
  type ProviderMessageId
} from '@shared/domain/ids'
import type { Attachment, EmailAddress } from '@shared/domain/model'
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

/**
 * Real Microsoft Graph adapter (Outlook mail). Implemented but INACTIVE until OAuth credentials are
 * configured and the account is signed in.
 *
 * Auth: MSAL (PublicClientApplication) auth-code + PKCE loopback flow. The MSAL token cache (which
 * holds the refresh token + account) is serialized into SecretStore under `graph:<accountId>:tokens`.
 * Per-request access tokens are minted fresh via acquireTokenSilent in a custom AuthenticationProvider.
 *
 * Incremental: Graph delta query (/me/mailFolders/inbox/messages/delta). The opaque @odata.deltaLink
 * is serialized into ProviderCursor. A 410 Gone on the deltaLink signals resyncRequired.
 *
 * Push: Graph change-notification subscriptions are signal-only; on desktop we fall back to an
 * interval poll that calls onSignal() (the sync engine then calls changesSince()).
 */

const SCHEME = 'graph'
const PAGE_SIZE = 50
const POLL_INTERVAL_MS = 30_000
const AUTHORITY = 'https://login.microsoftonline.com/common'
const SCOPES = ['Mail.ReadWrite', 'Mail.Send', 'User.Read', 'offline_access']
const LOOPBACK_PORT = 38274
const REDIRECT_URI = `http://localhost:${LOOPBACK_PORT}`

/** Fields we $select on /messages. */
const MESSAGE_SELECT = [
  'id',
  'conversationId',
  'internetMessageId',
  'subject',
  'bodyPreview',
  'body',
  'from',
  'toRecipients',
  'ccRecipients',
  'receivedDateTime',
  'isRead',
  'flag',
  'parentFolderId',
  'categories',
  'hasAttachments'
].join(',')

// ---- precise local shapes for the Graph payloads we read (we never use `any`) ----

interface GraphEmailAddress {
  name?: string
  address?: string
}
interface GraphRecipient {
  emailAddress?: GraphEmailAddress
}
interface GraphItemBody {
  contentType?: 'text' | 'html' | string
  content?: string
}
interface GraphFollowupFlag {
  flagStatus?: 'notFlagged' | 'complete' | 'flagged' | string
}
interface GraphAttachment {
  id?: string
  name?: string
  contentType?: string
  size?: number
}
interface GraphMessage {
  id?: string
  conversationId?: string
  internetMessageId?: string
  subject?: string
  bodyPreview?: string
  body?: GraphItemBody
  from?: GraphRecipient
  sender?: GraphRecipient
  toRecipients?: GraphRecipient[]
  ccRecipients?: GraphRecipient[]
  receivedDateTime?: string
  isRead?: boolean
  flag?: GraphFollowupFlag
  parentFolderId?: string
  categories?: string[]
  hasAttachments?: boolean
  /** present on delta payloads for removed items */
  '@removed'?: { reason?: string }
}
interface GraphCollection<T> {
  value: T[]
  '@odata.nextLink'?: string
  '@odata.deltaLink'?: string
}
interface GraphUser {
  mail?: string
  userPrincipalName?: string
  displayName?: string
  proxyAddresses?: string[]
}

/** Anchor we serialize into ProviderCursor. */
interface CursorAnchor {
  deltaLink: string
}

/** A GraphError-shaped object (the SDK throws these; we narrow structurally to avoid a hard dep). */
function statusCodeOf(err: unknown): number | null {
  if (typeof err === 'object' && err !== null && 'statusCode' in err) {
    const sc = (err as { statusCode?: unknown }).statusCode
    if (typeof sc === 'number') return sc
  }
  return null
}

export class GraphProvider implements MailProvider {
  readonly kind = 'microsoft' as const
  readonly accountId: AccountId

  private readonly secretKey: string
  private msal: PublicClientApplication | null = null
  private cachedAccount: AccountInfo | null = null
  private client: Client | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null

  constructor(
    private cfg: MailAccountConfig,
    private deps: ProviderDeps
  ) {
    this.accountId = cfg.id
    this.secretKey = `${SCHEME}:${this.accountId}:tokens`
  }

  // ---- configuration / auth plumbing -------------------------------------------------

  private clientId(): string {
    const id = process.env.GRAPH_CLIENT_ID
    if (!id) {
      throw new Error(
        'GRAPH_CLIENT_ID is not set. Register an Azure AD app (public client, redirect ' +
          `${REDIRECT_URI}) and set GRAPH_CLIENT_ID before signing in.`
      )
    }
    return id
  }

  private notConfigured(): never {
    throw new Error(
      `Outlook account ${this.cfg.email} is not configured. Add OAuth credentials and sign in (Settings → Accounts).`
    )
  }

  /** Build (or reuse) the MSAL app, hydrating its token cache from SecretStore if present. */
  private getMsal(): PublicClientApplication {
    if (this.msal) return this.msal
    const serialized = this.deps.secrets.get(this.secretKey)
    this.msal = new PublicClientApplication({
      auth: { clientId: this.clientId(), authority: AUTHORITY },
      cache: serialized
        ? {
            cachePlugin: {
              beforeCacheAccess: async (ctx) => {
                const blob = this.deps.secrets.get(this.secretKey)
                if (blob) ctx.tokenCache.deserialize(blob)
              },
              afterCacheAccess: async (ctx) => {
                if (ctx.cacheHasChanged) {
                  this.deps.secrets.set(this.secretKey, ctx.tokenCache.serialize())
                }
              }
            }
          }
        : {
            cachePlugin: {
              beforeCacheAccess: async () => {},
              afterCacheAccess: async (ctx) => {
                if (ctx.cacheHasChanged) {
                  this.deps.secrets.set(this.secretKey, ctx.tokenCache.serialize())
                }
              }
            }
          }
    })
    return this.msal
  }

  /** Resolve the cached MSAL account or throw "not configured". */
  private async getAccount(): Promise<AccountInfo> {
    if (this.cachedAccount) return this.cachedAccount
    if (!this.deps.secrets.has(this.secretKey)) this.notConfigured()
    const cache = this.getMsal().getTokenCache()
    const accounts = await cache.getAllAccounts()
    const match =
      accounts.find((a) => a.username?.toLowerCase() === this.cfg.email.toLowerCase()) ?? accounts[0]
    if (!match) this.notConfigured()
    this.cachedAccount = match
    return match
  }

  /** Mint a fresh access token via acquireTokenSilent (uses the stored refresh token). */
  private async acquireToken(): Promise<string> {
    const account = await this.getAccount()
    const result = await this.getMsal().acquireTokenSilent({ account, scopes: SCOPES })
    return result.accessToken
  }

  private authProvider(): AuthenticationProvider {
    return {
      getAccessToken: () => this.acquireToken()
    }
  }

  private getClient(): Client {
    if (this.client) return this.client
    this.client = Client.initWithMiddleware({ authProvider: this.authProvider() })
    return this.client
  }

  // ---- interactive sign-in (loopback auth-code + PKCE) -------------------------------

  /**
   * Perform the loopback OAuth flow: open the system browser to the Microsoft consent page, capture
   * the auth code on a localhost server, exchange it (with PKCE) for tokens, and persist the MSAL
   * cache (incl. refresh token) into SecretStore. Interactive entry point; requires GRAPH_CLIENT_ID.
   */
  async signIn(): Promise<ProviderAccountProfile> {
    const msal = this.getMsal()
    const crypto = new CryptoProvider()
    const { verifier, challenge } = await crypto.generatePkceCodes()
    const state = crypto.createNewGuid()

    const authUrl = await msal.getAuthCodeUrl({
      scopes: SCOPES,
      redirectUri: REDIRECT_URI,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      state,
      prompt: 'select_account'
    })

    const code = await this.waitForLoopbackCode(authUrl, state)

    const result: AuthenticationResult = await msal.acquireTokenByCode({
      scopes: SCOPES,
      redirectUri: REDIRECT_URI,
      code,
      codeVerifier: verifier,
      state
    })

    this.cachedAccount = result.account
    this.client = null // rebuild with the now-populated cache
    this.deps.logger.info(`graph signIn complete for ${result.account?.username ?? this.cfg.email}`)
    return this.connect()
  }

  /** Open the browser and resolve with the `code` query param delivered to the loopback server. */
  private waitForLoopbackCode(authUrl: string, expectedState: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => {
        try {
          const url = new URL(req.url ?? '', REDIRECT_URI)
          const code = url.searchParams.get('code')
          const returnedState = url.searchParams.get('state')
          const error = url.searchParams.get('error')
          res.writeHead(200, { 'Content-Type': 'text/html' })
          res.end(
            `<html><body style="font-family:sans-serif"><h2>${
              error ? 'Sign-in failed' : 'Signed in — you can close this tab.'
            }</h2></body></html>`
          )
          server.close()
          if (error) return reject(new Error(`OAuth error: ${error}`))
          if (returnedState !== expectedState) return reject(new Error('OAuth state mismatch'))
          if (!code) return reject(new Error('OAuth callback missing authorization code'))
          resolve(code)
        } catch (e) {
          server.close()
          reject(e instanceof Error ? e : new Error(String(e)))
        }
      })
      server.on('error', reject)
      server.listen(LOOPBACK_PORT, () => {
        void shell.openExternal(authUrl)
      })
    })
  }

  // ---- MailProvider: read paths ------------------------------------------------------

  async connect(): Promise<ProviderAccountProfile> {
    if (!this.deps.secrets.has(this.secretKey)) this.notConfigured()
    const user = (await this.getClient()
      .api('/me')
      .select('mail,userPrincipalName,displayName,proxyAddresses')
      .get()) as GraphUser
    const email = user.mail ?? user.userPrincipalName ?? this.cfg.email
    const aliases = new Set<string>([email, ...this.cfg.aliases])
    for (const proxy of user.proxyAddresses ?? []) {
      // SMTP:primary / smtp:alias
      const addr = proxy.replace(/^smtp:/i, '')
      if (addr.includes('@')) aliases.add(addr)
    }
    return {
      email,
      displayName: user.displayName ?? this.cfg.displayName,
      aliases: [...aliases]
    }
  }

  async backfill(pageToken: string | null): Promise<BackfillPage> {
    const client = this.getClient()

    // Capture the delta anchor at the START of the very first page so the engine can switch to
    // incremental once backfill finishes (returned only on the final page).
    let startCursor: ProviderCursor | null = null
    if (pageToken === null) {
      startCursor = await this.captureDeltaAnchor()
    }

    const collection = (
      pageToken
        ? await client.api(pageToken).get()
        : await client
            .api('/me/mailFolders/inbox/messages')
            .top(PAGE_SIZE)
            .orderby('receivedDateTime desc')
            .select(MESSAGE_SELECT)
            .get()
    ) as GraphCollection<GraphMessage>

    const messages = collection.value.map((m) => this.normalize(m)).filter((m): m is NormalizedMessage => m !== null)
    const nextPageToken = collection['@odata.nextLink'] ?? null

    return {
      messages,
      nextPageToken,
      // cursor only on the final page
      cursor: nextPageToken === null ? startCursor : null
    }
  }

  /** Walk the delta query to its end purely to obtain the current @odata.deltaLink (the anchor). */
  private async captureDeltaAnchor(): Promise<ProviderCursor> {
    const client = this.getClient()
    let resp = (await client
      .api('/me/mailFolders/inbox/messages/delta')
      .select(MESSAGE_SELECT)
      .get()) as GraphCollection<GraphMessage>
    while (resp['@odata.nextLink']) {
      resp = (await client.api(resp['@odata.nextLink']).get()) as GraphCollection<GraphMessage>
    }
    const deltaLink = resp['@odata.deltaLink']
    if (!deltaLink) throw new Error('Graph delta query did not return a deltaLink')
    return this.encodeCursor({ deltaLink })
  }

  async changesSince(cursor: ProviderCursor): Promise<ChangesResult> {
    const client = this.getClient()
    let anchor: CursorAnchor
    try {
      anchor = this.decodeCursor(cursor)
    } catch {
      // unparseable cursor → force a full re-backfill
      return { changes: [], cursor, resyncRequired: true }
    }

    const changes: ProviderChange[] = []
    let link = anchor.deltaLink
    try {
      for (;;) {
        const resp = (await client.api(link).get()) as GraphCollection<GraphMessage>
        for (const m of resp.value) {
          if (m['@removed']) {
            if (m.id) changes.push({ kind: 'delete', providerId: asProviderMessageId(m.id) })
            continue
          }
          const normalized = this.normalize(m)
          if (normalized) changes.push({ kind: 'upsert', message: normalized })
        }
        if (resp['@odata.nextLink']) {
          link = resp['@odata.nextLink']
          continue
        }
        const nextDelta = resp['@odata.deltaLink']
        if (!nextDelta) throw new Error('Graph delta page returned neither nextLink nor deltaLink')
        return { changes, cursor: this.encodeCursor({ deltaLink: nextDelta }) }
      }
    } catch (err) {
      // 410 Gone → the delta token expired; caller must drop the cursor and re-backfill.
      if (statusCodeOf(err) === 410) {
        return { changes: [], cursor, resyncRequired: true }
      }
      throw err
    }
  }

  watch(onSignal: () => void): () => void {
    if (this.pollTimer) return () => this.stopPolling()
    this.pollTimer = setInterval(() => onSignal(), POLL_INTERVAL_MS)
    return () => this.stopPolling()
  }

  private stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = null
  }

  // ---- MailProvider: write-back ------------------------------------------------------

  async setFlags(
    providerId: ProviderMessageId,
    flags: { isRead?: boolean; isStarred?: boolean }
  ): Promise<void> {
    const patch: Record<string, unknown> = {}
    if (flags.isRead !== undefined) patch.isRead = flags.isRead
    if (flags.isStarred !== undefined) {
      patch.flag = { flagStatus: flags.isStarred ? 'flagged' : 'notFlagged' }
    }
    if (Object.keys(patch).length === 0) return
    await this.getClient().api(`/me/messages/${providerId}`).patch(patch)
  }

  async modifyLabels(providerId: ProviderMessageId, add: string[], remove: string[]): Promise<void> {
    // Graph has no atomic add/remove for categories — read current set, mutate, PATCH back.
    const client = this.getClient()
    const current = (await client
      .api(`/me/messages/${providerId}`)
      .select('categories')
      .get()) as GraphMessage
    const set = new Set<string>(current.categories ?? [])
    add.forEach((l) => set.add(l))
    remove.forEach((l) => set.delete(l))
    await client.api(`/me/messages/${providerId}`).patch({ categories: [...set] })
  }

  async move(providerId: ProviderMessageId, folder: string): Promise<void> {
    // `folder` may be a well-known name (inbox/archive/…) or a raw Graph folder id; Graph accepts both.
    await this.getClient().api(`/me/messages/${providerId}/move`).post({ destinationId: folder })
  }

  async send(input: SendInput): Promise<void> {
    const toRecipients = input.to.map((a) => this.toRecipient(a))
    const ccRecipients = (input.cc ?? []).map((a) => this.toRecipient(a))
    await this.getClient()
      .api('/me/sendMail')
      .post({
        message: {
          subject: input.subject,
          body: { contentType: 'text', content: input.bodyText },
          toRecipients,
          ccRecipients
        },
        saveToSentItems: true
      })
  }

  dispose(): void {
    this.stopPolling()
  }

  // ---- normalization / helpers -------------------------------------------------------

  private normalize(m: GraphMessage): NormalizedMessage | null {
    if (!m.id) return null
    const body = m.body ?? {}
    const isHtml = (body.contentType ?? '').toLowerCase() === 'html'
    const content = body.content ?? ''
    return {
      providerId: asProviderMessageId(m.id),
      providerThreadId: asProviderThreadId(m.conversationId ?? m.id),
      internetMessageId: m.internetMessageId ?? null,
      from: this.fromAddress(m.from ?? m.sender),
      to: (m.toRecipients ?? []).map((r) => this.fromAddress(r)),
      cc: (m.ccRecipients ?? []).map((r) => this.fromAddress(r)),
      subject: m.subject ?? '',
      snippet: m.bodyPreview ?? '',
      bodyText: isHtml ? '' : content,
      bodyHtml: isHtml ? content : null,
      date: m.receivedDateTime ? Date.parse(m.receivedDateTime) : Date.now(),
      isRead: m.isRead ?? false,
      isStarred: (m.flag?.flagStatus ?? 'notFlagged') === 'flagged',
      folder: m.parentFolderId ?? 'inbox',
      labels: m.categories ?? [],
      attachments: this.attachmentsOf(m)
    }
  }

  /**
   * Attachments are not expanded in the list/delta payloads (only hasAttachments). We surface an
   * empty array here; the sync engine fetches /messages/{id}/attachments on demand when opening a
   * message. Mapping kept for shape parity.
   */
  private attachmentsOf(_m: GraphMessage): Attachment[] {
    return []
  }

  private fromAddress(r: GraphRecipient | undefined): EmailAddress {
    const ea = r?.emailAddress
    const addr: EmailAddress = { email: ea?.address ?? '' }
    if (ea?.name) addr.name = ea.name
    return addr
  }

  private toRecipient(a: EmailAddress): GraphRecipient {
    return { emailAddress: { address: a.email, name: a.name } }
  }

  private encodeCursor(anchor: CursorAnchor): ProviderCursor {
    return asCursor(JSON.stringify(anchor))
  }

  private decodeCursor(cursor: ProviderCursor): CursorAnchor {
    const parsed = JSON.parse(cursor) as Partial<CursorAnchor>
    if (typeof parsed.deltaLink !== 'string') throw new Error('cursor missing deltaLink')
    return { deltaLink: parsed.deltaLink }
  }
}
