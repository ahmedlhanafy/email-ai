import { createServer } from 'http'
import { URL } from 'url'
import { shell } from 'electron'
import { Client, ResponseType } from '@microsoft/microsoft-graph-client'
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
import { htmlToText } from './html-to-text'
import { withRetry } from '../retry'
import { parseUnsubscribe } from '../../extract/parse-unsubscribe'

/**
 * Real Microsoft Graph adapter (Outlook mail). Implemented but INACTIVE until OAuth credentials are
 * configured and the account is signed in.
 *
 * Auth: MSAL (PublicClientApplication) auth-code + PKCE loopback flow. The MSAL token cache (which
 * holds the refresh token + account) is serialized into SecretStore under `graph:<accountId>:tokens`.
 * Per-request access tokens are minted fresh via acquireTokenSilent in a custom AuthenticationProvider.
 *
 * Incremental: a per-folder Graph delta query (/me/mailFolders/{folder}/messages/delta) across all
 * well-known folders (Inbox, SentItems, Drafts, Archive, DeletedItems, JunkEmail). The opaque
 * @odata.deltaLink for each folder is serialized into a single ProviderCursor. A 410 Gone on any
 * deltaLink signals resyncRequired.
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

/**
 * Well-known Graph mail folders we sync, keyed by the Graph wellKnownName used directly in the
 * /me/mailFolders/{name} path, mapped to the canonical well-known folder identity expected by
 * storage (wellKnownOf recognizes the lowercase values exactly).
 */
const SYNCED_FOLDERS: ReadonlyArray<{ graph: string; well: string }> = [
  { graph: 'inbox', well: 'inbox' },
  { graph: 'sentitems', well: 'sent' },
  { graph: 'drafts', well: 'drafts' },
  { graph: 'archive', well: 'archive' },
  { graph: 'deleteditems', well: 'trash' },
  { graph: 'junkemail', well: 'spam' }
]

/**
 * Centralized canonical well-known folder → Graph folder mapping for write-back (move/trash). Mirrors
 * SYNCED_FOLDERS but indexed by the well-known identity. Unknown values pass through verbatim (Graph
 * accepts a raw folder id as a move destinationId).
 */
function graphFolderId(folder: string): string {
  const match = SYNCED_FOLDERS.find((f) => f.well === folder.trim().toLowerCase())
  return match ? match.graph : folder
}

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
  'hasAttachments',
  // Internet headers carry RFC 2369/8058 List-Unsubscribe (Graph omits them unless explicitly
  // selected; the delta endpoint may still drop them — see normalize()).
  'internetMessageHeaders'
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
  isInline?: boolean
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
  /** raw internet headers (only when $select'd); the delta endpoint may omit these */
  internetMessageHeaders?: Array<{ name?: string; value?: string }>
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

/**
 * Anchor we serialize into ProviderCursor: one deltaLink per synced folder, keyed by the canonical
 * well-known folder identity.
 */
interface CursorAnchor {
  /** well-known folder identity (inbox/sent/drafts/archive/trash/spam) → opaque @odata.deltaLink */
  deltaLinks: Record<string, string>
}

/**
 * A GraphError-shaped object (the SDK throws these; we narrow structurally to avoid a hard dep). Also
 * recognizes the `status` carried by a classified ProviderError (the retry wrapper rethrows those), so
 * the 410-Gone resync check below still fires after a call goes through withRetry.
 */
function statusCodeOf(err: unknown): number | null {
  if (typeof err === 'object' && err !== null) {
    const e = err as { statusCode?: unknown; status?: unknown }
    if (typeof e.statusCode === 'number') return e.statusCode
    if (typeof e.status === 'number') return e.status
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

  /**
   * Wrap a single Graph request in the shared retry/backoff helper: transient failures (429/5xx/
   * network) retry with jittered backoff honoring Retry-After; auth/fatal surface as a classified
   * ProviderError whose `.status` still feeds the 410-Gone resync check in changesSince.
   */
  private run<T>(label: string, fn: () => Promise<T>): Promise<T> {
    return withRetry(fn, { label: `graph.${label}`, log: this.deps.logger })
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
    const client = this.getClient()
    const user = (await this.run('me.get', () =>
      client.api('/me').select('mail,userPrincipalName,displayName,proxyAddresses').get()
    )) as GraphUser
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

    // Capture the per-folder delta anchors at the START of the very first page so the engine can
    // switch to incremental once backfill finishes (returned only on the final page).
    let startCursor: ProviderCursor | null = null
    const state = pageToken === null ? { folder: 0, link: null as string | null } : this.decodeBackfillToken(pageToken)
    if (pageToken === null) {
      startCursor = await this.captureDeltaAnchor()
    }

    // Walk folders sequentially. Each call returns one Graph page; we advance to the next folder
    // once a folder's nextLink runs out, so the whole set is covered before backfill completes.
    const folder = SYNCED_FOLDERS[state.folder]
    if (!folder) {
      // Defensive: token referenced a folder past the end → nothing left to backfill.
      return { messages: [], nextPageToken: null, cursor: startCursor }
    }

    const collection = (await this.run('backfill.page', () => {
      if (state.link) return client.api(state.link).get()
      return client
        .api(`/me/mailFolders/${folder.graph}/messages`)
        .top(PAGE_SIZE)
        .orderby('receivedDateTime desc')
        .select(MESSAGE_SELECT)
        .get()
    })) as GraphCollection<GraphMessage>

    const normalized = await Promise.all(collection.value.map((m) => this.normalize(m, folder.well)))
    const messages = normalized.filter((m): m is NormalizedMessage => m !== null)

    const folderNext = collection['@odata.nextLink'] ?? null
    let nextPageToken: string | null
    if (folderNext) {
      nextPageToken = this.encodeBackfillToken({ folder: state.folder, link: folderNext })
    } else if (state.folder + 1 < SYNCED_FOLDERS.length) {
      nextPageToken = this.encodeBackfillToken({ folder: state.folder + 1, link: null })
    } else {
      nextPageToken = null
    }

    return {
      messages,
      nextPageToken,
      // cursor only on the final page (all folders exhausted)
      cursor: nextPageToken === null ? startCursor : null
    }
  }

  /**
   * Walk each folder's delta query to its end purely to obtain the current @odata.deltaLink (the
   * per-folder anchor). Run sequentially to keep the single-writer Graph client calm.
   */
  private async captureDeltaAnchor(): Promise<ProviderCursor> {
    const client = this.getClient()
    const deltaLinks: Record<string, string> = {}
    for (const folder of SYNCED_FOLDERS) {
      let resp = (await this.run('delta.anchor', () =>
        client.api(`/me/mailFolders/${folder.graph}/messages/delta`).select(MESSAGE_SELECT).get()
      )) as GraphCollection<GraphMessage>
      while (resp['@odata.nextLink']) {
        const next = resp['@odata.nextLink']
        resp = (await this.run('delta.anchor.page', () =>
          client.api(next).get()
        )) as GraphCollection<GraphMessage>
      }
      const deltaLink = resp['@odata.deltaLink']
      if (!deltaLink) throw new Error(`Graph delta query for ${folder.graph} did not return a deltaLink`)
      deltaLinks[folder.well] = deltaLink
    }
    return this.encodeCursor({ deltaLinks })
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
    const nextDeltaLinks: Record<string, string> = {}
    try {
      // Drain each folder's delta independently; each yields a fresh per-folder deltaLink.
      for (const folder of SYNCED_FOLDERS) {
        const startLink = anchor.deltaLinks[folder.well]
        // A folder missing from the cursor (e.g. cursor predates multi-folder sync) forces resync
        // so we don't silently skip it forever.
        if (!startLink) return { changes: [], cursor, resyncRequired: true }
        let link = startLink
        for (;;) {
          const current = link
          const resp = (await this.run('delta.page', () =>
            client.api(current).get()
          )) as GraphCollection<GraphMessage>
          for (const m of resp.value) {
            if (m['@removed']) {
              if (m.id) changes.push({ kind: 'delete', providerId: asProviderMessageId(m.id) })
              continue
            }
            const normalized = await this.normalize(m, folder.well)
            if (normalized) changes.push({ kind: 'upsert', message: normalized })
          }
          if (resp['@odata.nextLink']) {
            link = resp['@odata.nextLink']
            continue
          }
          const nextDelta = resp['@odata.deltaLink']
          if (!nextDelta) throw new Error('Graph delta page returned neither nextLink nor deltaLink')
          nextDeltaLinks[folder.well] = nextDelta
          break
        }
      }
      return { changes, cursor: this.encodeCursor({ deltaLinks: nextDeltaLinks }) }
    } catch (err) {
      // 410 Gone → a delta token expired; caller must drop the cursor and re-backfill.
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
    const client = this.getClient()
    await this.run('messages.patch', () => client.api(`/me/messages/${providerId}`).patch(patch))
  }

  async modifyLabels(providerId: ProviderMessageId, add: string[], remove: string[]): Promise<void> {
    // Graph has no atomic add/remove for categories — read current set, mutate, PATCH back.
    const client = this.getClient()
    const current = (await this.run('categories.get', () =>
      client.api(`/me/messages/${providerId}`).select('categories').get()
    )) as GraphMessage
    const set = new Set<string>(current.categories ?? [])
    add.forEach((l) => set.add(l))
    remove.forEach((l) => set.delete(l))
    await this.run('categories.patch', () =>
      client.api(`/me/messages/${providerId}`).patch({ categories: [...set] })
    )
  }

  async move(providerId: ProviderMessageId, folder: string): Promise<void> {
    // Map the canonical well-known folder identity to the Graph wellKnownName; pass anything else
    // through verbatim (a raw Graph folder id, which the move endpoint also accepts).
    const destinationId = graphFolderId(folder)
    const client = this.getClient()
    await this.run('messages.move', () =>
      client.api(`/me/messages/${providerId}/move`).post({ destinationId })
    )
  }

  /** Graph trash = move the message into the DeletedItems folder (recoverable). */
  async trash(providerId: ProviderMessageId): Promise<void> {
    const client = this.getClient()
    await this.run('messages.trash', () =>
      client.api(`/me/messages/${providerId}/move`).post({ destinationId: 'deleteditems' })
    )
  }

  /** Permanent delete: DELETE /me/messages/{id} (skips DeletedItems, not recoverable). */
  async deletePermanently(providerId: ProviderMessageId): Promise<void> {
    const client = this.getClient()
    await this.run('messages.delete', () => client.api(`/me/messages/${providerId}`).delete())
  }

  async send(input: SendInput): Promise<void> {
    const client = this.getClient()
    await this.run('sendMail', () =>
      client.api('/me/sendMail').post({
        message: this.buildGraphMessage(input),
        saveToSentItems: true
      })
    )
  }

  // ---- drafts (synced to the provider) ----

  /** Create a draft message resource (POST /me/messages creates it in Drafts). */
  async createDraft(input: SendInput): Promise<{ providerDraftId: string }> {
    const client = this.getClient()
    const created = (await this.run('draft.create', () =>
      client.api('/me/messages').post(this.buildGraphMessage(input))
    )) as GraphMessage
    if (!created.id) throw new Error('Graph POST /me/messages did not return a draft id')
    return { providerDraftId: created.id }
  }

  /** Overwrite a draft's fields. PATCH replaces recipients/body wholesale. */
  async updateDraft(providerDraftId: string, input: SendInput): Promise<void> {
    const client = this.getClient()
    await this.run('draft.update', () =>
      client.api(`/me/messages/${providerDraftId}`).patch(this.buildGraphMessage(input))
    )
  }

  async deleteDraft(providerDraftId: string): Promise<void> {
    const client = this.getClient()
    await this.run('draft.delete', () => client.api(`/me/messages/${providerDraftId}`).delete())
  }

  /** Send a draft created via POST /me/messages. */
  async sendDraft(providerDraftId: string): Promise<void> {
    const client = this.getClient()
    await this.run('draft.send', () => client.api(`/me/messages/${providerDraftId}/send`).post({}))
  }

  /**
   * Build the Graph message resource shared by sendMail / draft create / draft patch. Sets HTML or
   * text body, recipients, base64 file attachments, and In-Reply-To/References via
   * internetMessageHeaders when the (handler-resolved) reply headers are present.
   */
  private buildGraphMessage(input: SendInput): Record<string, unknown> {
    const hasHtml = typeof input.bodyHtml === 'string' && input.bodyHtml.length > 0
    const message: Record<string, unknown> = {
      subject: input.subject,
      body: hasHtml
        ? { contentType: 'html', content: input.bodyHtml }
        : { contentType: 'text', content: input.bodyText },
      toRecipients: input.to.map((a) => this.toRecipient(a)),
      ccRecipients: (input.cc ?? []).map((a) => this.toRecipient(a)),
      bccRecipients: (input.bcc ?? []).map((a) => this.toRecipient(a))
    }

    if (input.from) {
      message.from = this.toRecipient({ email: input.from })
    }

    if (input.attachments && input.attachments.length > 0) {
      message.attachments = input.attachments.map((att) => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: att.filename,
        contentType: att.mimeType,
        contentBytes: att.data
      }))
    }

    // Custom internet headers must each be <= 5 and names must start with "X-" OR be standard
    // threading headers, which Graph allows on draft/create. In-Reply-To/References are accepted.
    const headers: Array<{ name: string; value: string }> = []
    if (input.inReplyToInternetMessageId) {
      headers.push({ name: 'In-Reply-To', value: input.inReplyToInternetMessageId })
      const refs =
        input.referencesInternetMessageIds && input.referencesInternetMessageIds.length > 0
          ? input.referencesInternetMessageIds
          : [input.inReplyToInternetMessageId]
      headers.push({ name: 'References', value: refs.join(' ') })
    }
    if (headers.length > 0) message.internetMessageHeaders = headers

    return message
  }

  async getAttachment(
    providerId: ProviderMessageId,
    attachmentId: string
  ): Promise<{ filename: string; mimeType: string; data: string }> {
    const client = this.getClient()
    // The attachment resource carries metadata; fileAttachment also includes base64 contentBytes.
    const att = (await this.run('attachment.get', () =>
      client.api(`/me/messages/${providerId}/attachments/${attachmentId}`).get()
    )) as GraphAttachment & { contentBytes?: string }
    let data = att.contentBytes
    if (typeof data !== 'string') {
      // referenceAttachment / itemAttachment have no contentBytes — fall back to the raw $value bytes.
      const raw = (await this.run('attachment.value', () =>
        client
          .api(`/me/messages/${providerId}/attachments/${attachmentId}/$value`)
          .responseType(ResponseType.ARRAYBUFFER)
          .get()
      )) as ArrayBuffer
      data = Buffer.from(raw).toString('base64')
    }
    return {
      filename: att.name ?? attachmentId,
      mimeType: att.contentType ?? 'application/octet-stream',
      data
    }
  }

  async getUnsubscribe(providerId: ProviderMessageId): Promise<UnsubscribeInfo | undefined> {
    const client = this.getClient()
    const msg = (await this.run('messages.headers', () =>
      client.api(`/me/messages/${providerId}`).select('internetMessageHeaders').get()
    )) as { internetMessageHeaders?: Array<{ name?: string; value?: string }> }
    const headers = msg.internetMessageHeaders ?? []
    const header = (name: string): string | undefined =>
      headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value
    return parseUnsubscribe(header('List-Unsubscribe'), header('List-Unsubscribe-Post'))
  }

  dispose(): void {
    this.stopPolling()
  }

  // ---- normalization / helpers -------------------------------------------------------

  /**
   * @param well the canonical well-known folder identity the message was discovered under (the
   *   folder whose delta/backfill page yielded it). Used as `folder` so storage can scope it via
   *   wellKnownOf; falls back to the raw parentFolderId only when unknown.
   */
  private async normalize(m: GraphMessage, well: string): Promise<NormalizedMessage | null> {
    if (!m.id) return null
    const body = m.body ?? {}
    const isHtml = (body.contentType ?? '').toLowerCase() === 'html'
    const content = body.content ?? ''
    // HTML bodies carry no plain text, so derive a rough fallback so bodyText is never empty
    // (search/embeddings/snippets depend on it). Prefer bodyPreview when there's nothing else.
    const bodyText = isHtml ? htmlToText(content) || (m.bodyPreview ?? '') : content
    // RFC 2369/8058 opt-out metadata, parsed from the internet headers. Graph only surfaces these
    // when internetMessageHeaders is $select'd, and its delta endpoint sometimes omits the array even
    // then — in that case unsubscribe stays undefined until a full fetch repopulates it.
    const header = (name: string): string | undefined =>
      m.internetMessageHeaders?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value
    const unsubscribe = parseUnsubscribe(header('List-Unsubscribe'), header('List-Unsubscribe-Post'))
    return {
      providerId: asProviderMessageId(m.id),
      providerThreadId: asProviderThreadId(m.conversationId ?? m.id),
      internetMessageId: m.internetMessageId ?? null,
      from: this.fromAddress(m.from ?? m.sender),
      to: (m.toRecipients ?? []).map((r) => this.fromAddress(r)),
      cc: (m.ccRecipients ?? []).map((r) => this.fromAddress(r)),
      subject: m.subject ?? '',
      snippet: m.bodyPreview ?? '',
      bodyText,
      bodyHtml: isHtml ? content : null,
      date: m.receivedDateTime ? Date.parse(m.receivedDateTime) : Date.now(),
      isRead: m.isRead ?? false,
      isStarred: (m.flag?.flagStatus ?? 'notFlagged') === 'flagged',
      folder: well || m.parentFolderId || 'inbox',
      labels: m.categories ?? [],
      attachments: await this.attachmentsOf(m),
      ...(unsubscribe ? { unsubscribe } : {})
    }
  }

  /**
   * Attachments are not expanded in list/delta payloads (only hasAttachments). For messages that
   * carry attachments we fetch the lightweight metadata collection (id/name/contentType/size/
   * isInline — never the bytes) and map it to the canonical Attachment[]. The bytes are fetched
   * lazily by getAttachment when the user opens one. Per-message failures degrade to an empty list
   * (logged) so a single bad message never fails the whole sync; messages without attachments skip
   * the round-trip entirely.
   */
  private async attachmentsOf(m: GraphMessage): Promise<Attachment[]> {
    if (!m.hasAttachments || !m.id) return []
    const messageId = m.id
    try {
      const client = this.getClient()
      const collection = (await this.run('attachments.list', () =>
        client
          .api(`/me/messages/${messageId}/attachments`)
          .select('id,name,contentType,size,isInline')
          .get()
      )) as GraphCollection<GraphAttachment>
      const out: Attachment[] = []
      for (const a of collection.value ?? []) {
        // Skip inline parts (embedded images referenced by the HTML body, not user-facing files),
        // matching the attachment list the UI expects.
        if (a.isInline) continue
        if (!a.id) continue
        out.push({
          id: a.id,
          filename: a.name ?? a.id,
          mimeType: a.contentType ?? 'application/octet-stream',
          size: a.size ?? 0
        })
      }
      return out
    } catch (err) {
      this.deps.logger.warn(
        `graph attachments.list failed for message ${messageId}: ${
          err instanceof Error ? err.message : String(err)
        }`
      )
      return []
    }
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
    const links = parsed.deltaLinks
    if (typeof links !== 'object' || links === null) throw new Error('cursor missing deltaLinks')
    const deltaLinks: Record<string, string> = {}
    for (const [k, v] of Object.entries(links)) {
      if (typeof v !== 'string') throw new Error('cursor deltaLinks entry is not a string')
      deltaLinks[k] = v
    }
    return { deltaLinks }
  }

  /** Opaque backfill paging token: which folder we're on + that folder's @odata.nextLink. */
  private encodeBackfillToken(state: { folder: number; link: string | null }): string {
    return JSON.stringify(state)
  }

  private decodeBackfillToken(token: string): { folder: number; link: string | null } {
    const parsed = JSON.parse(token) as { folder?: unknown; link?: unknown }
    const folder = typeof parsed.folder === 'number' ? parsed.folder : 0
    const link = typeof parsed.link === 'string' ? parsed.link : null
    return { folder, link }
  }
}
