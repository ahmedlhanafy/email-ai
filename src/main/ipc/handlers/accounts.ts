import { newAccountId } from '@shared/domain/ids'
import { familyOf, type ProviderFamily, type ProviderKind } from '@shared/domain/model'
import type { ChangeSetItem } from '@shared/domain/events'
import type { AppContainer } from '../../core/service-container'
import type { MailAccountConfig } from '../../providers/provider-registry'

/**
 * Account management handlers (AppContainer style). Adding an account constructs a provider,
 * runs interactive signIn(), persists the resolved identity + tokens, and kicks off the initial
 * backfill via the sync manager. Removing disposes the provider and cascade-deletes all account
 * data, emitting a deletion changeset so the renderer can drop the rows.
 */
export function registerAccountsHandlers(c: AppContainer): void {
  const repos = c.repos

  // 'accounts:list' reuses 'mail:listAccounts' (registered in mail.ts) — no duplicate handler.

  c.registry.handle('accounts:add', async ({ provider }) => {
    const cfg = freshConfig(provider, c.providers.providerMode)

    // signIn() acquires tokens (opening the browser as needed) and resolves identity.
    // It ends by connect()-ing, leaving the provider authenticated and cached for backfill.
    const mailProvider = c.providers.providerFor(cfg)
    const profile = await mailProvider.signIn()

    repos.accounts.upsert({
      id: cfg.id,
      kind: cfg.kind,
      family: familyOf(cfg.kind),
      email: profile.email,
      displayName: profile.displayName,
      aliases: profile.aliases,
      signature: null,
      createdAt: Date.now(),
      demoPersona: null
    })

    const account = repos.accounts.get(cfg.id)
    if (!account) throw new Error('failed to persist account')

    // Initial backfill in the background; the renderer reacts to sync:progress / sync:changeset.
    void c.sync.syncAccount(cfg.id, mailProvider).catch((e) =>
      c.logger.error(`initial backfill failed for ${account.email}`, e)
    )

    // Attach the live watcher (poll + IMAP IDLE) NOW — startWatching() already ran at boot before this
    // account existed, so without this the account would backfill once and then never be polled for new
    // mail until the next restart. The syncAccount 'syncing' guard prevents overlap with the backfill above.
    c.sync.watchAccount(cfg.id, mailProvider)

    return account
  })

  c.registry.handle('accounts:reauth', async ({ accountId }) => {
    const existing = repos.accounts.get(accountId)
    if (!existing) throw new Error('account not found')

    // Re-run interactive signIn() for the SAME account id — refreshes the stored token and grants any
    // newly-required scopes (e.g. the IMAP mail.google.com scope). providerFor returns the live cached
    // provider instance, so its already-running watcher (poll + IMAP) keeps going; the IMAP listener
    // picks up the new token on its next reconnect. We deliberately do NOT re-backfill: the existing
    // cursor drives incremental sync, so the account's already-synced mail is preserved.
    const cfg: MailAccountConfig = {
      id: existing.id,
      kind: existing.kind,
      email: existing.email,
      displayName: existing.displayName,
      aliases: existing.aliases
    }
    const mailProvider = c.providers.providerFor(cfg)
    const profile = await mailProvider.signIn()

    repos.accounts.upsert({
      id: existing.id,
      kind: existing.kind,
      family: familyOf(existing.kind),
      email: profile.email,
      displayName: profile.displayName,
      aliases: profile.aliases,
      signature: existing.signature,
      createdAt: existing.createdAt,
      demoPersona: existing.demoPersona
    })
    const account = repos.accounts.get(existing.id)
    if (!account) throw new Error('failed to persist account')

    // A dead token arms SyncManager's circuit breaker and persists a terminal auth_error. OAuth has
    // now succeeded, so release both before requesting the immediate sync; otherwise syncAccount()
    // sees the old backoff, skips the retry, and the renderer keeps showing the reconnect banner.
    c.sync.accountReauthenticated(cfg.id)

    // Kick an immediate incremental sync (existing cursor); the live watcher already covers ongoing
    // syncs, so we don't re-attach it (that would duplicate the poll/IMAP).
    void c.sync.syncAccount(cfg.id, mailProvider).catch((e) =>
      c.logger.error(`reauth sync failed for ${account.email}`, e)
    )

    return account
  })

  c.registry.handle('accounts:remove', ({ accountId }) => {
    const account = repos.accounts.get(accountId)
    if (!account) throw new Error('account not found')

    // Tear down the live provider (timers/connections) before touching its data.
    c.providers.remove(accountId)

    // Snapshot the account's messages so we can (a) clear the vec virtual table (which has no
    // triggers and doesn't honor FK cascade) and (b) emit a deletion changeset for the renderer.
    // messages_fts is external-content with an AFTER DELETE trigger, so the cascaded message deletes
    // clean it up automatically — no manual FTS delete needed.
    const rows = repos.db
      .prepare(`SELECT id, thread_id FROM messages WHERE account_id = ?`)
      .all(accountId) as Array<{ id: string; thread_id: string }>

    const items: ChangeSetItem[] = rows.map((r) => ({
      messageId: r.id as ChangeSetItem['messageId'],
      threadId: r.thread_id as ChangeSetItem['threadId'],
      isNew: false,
      deleted: true
    }))

    const mailboxVersion = repos.tx(() => {
      const version = (repos.syncState.get(accountId)?.mailboxVersion ?? 0) + 1
      for (const r of rows) {
        repos.search.deleteVec(r.id as ChangeSetItem['messageId'])
      }
      // Cascade: deleting the account row removes threads/messages/labels/sync_state.
      repos.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(accountId)
      return version
    })

    // Wipe persisted OAuth tokens (no-op for mock accounts / providers that never stored any).
    c.secrets.delete(`gmail:${accountId}:tokens`)
    c.secrets.delete(`graph:${accountId}:tokens`)

    c.bus.emit('sync:changeset', { accountId, mailboxVersion, items })

    return { ok: true as const }
  })
}

/** Build a fresh config for a brand-new account, picking mock-* vs real kind per provider mode. */
function freshConfig(provider: ProviderFamily, mode: 'mock' | 'real'): MailAccountConfig {
  const id = newAccountId()
  const kind: ProviderKind =
    mode === 'mock' ? (provider === 'google' ? 'mock-google' : 'mock-microsoft') : provider
  // Real signIn() overwrites email/displayName/aliases from the resolved profile; mock returns
  // this canned identity verbatim, so make it unique per account to avoid collisions.
  const email = `${provider}-${id.toLowerCase()}@${provider === 'google' ? 'gmail.com' : 'outlook.com'}`
  return { id, kind, email, displayName: email, aliases: [email] }
}
