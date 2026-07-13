import { asAccountId, type AccountId } from '@shared/domain/ids'
import { familyOf, isMock, type ProviderKind } from '@shared/domain/model'
import type { MailProvider } from './types'
import { MockProvider } from './mock/mock-provider'
import { seedFor } from './mock/personas'
import { GmailProvider } from './real/gmail-provider'
import { GraphProvider } from './real/graph-provider'
import type { Repositories } from '../storage/repositories'
import type { SecretStore } from '../core/secret-store'
import type { Logger } from '../core/logger'

export interface MailAccountConfig {
  id: AccountId
  kind: ProviderKind
  email: string
  displayName: string
  aliases: string[]
  /** Set for demo accounts (a mock-* kind seeded from this persona); drives persona-specific seeding. */
  demoPersona?: string
}

export interface ProviderDeps {
  secrets: SecretStore
  logger: Logger
  /** push simulation cadence for mocks (ms); 0 disables */
  tickMs?: number
}

// Stable ids so sync_state survives restarts.
export const MOCK_GOOGLE_ACCOUNT: MailAccountConfig = {
  id: asAccountId('acct-mock-google'),
  kind: 'mock-google',
  email: 'ahmed@gmail.com',
  displayName: 'Ahmed (Gmail · mock)',
  aliases: ['ahmed@gmail.com', 'ahelhana@gmail.com']
}

export const MOCK_MICROSOFT_ACCOUNT: MailAccountConfig = {
  id: asAccountId('acct-mock-microsoft'),
  kind: 'mock-microsoft',
  email: 'ahmed@outlook.com',
  displayName: 'Ahmed (Outlook · mock)',
  aliases: ['ahmed@outlook.com']
}

export function createMailProvider(cfg: MailAccountConfig, deps: ProviderDeps): MailProvider {
  switch (cfg.kind) {
    case 'mock-google':
    case 'mock-microsoft':
      return new MockProvider({
        kind: cfg.kind,
        family: familyOf(cfg.kind),
        accountId: cfg.id,
        profile: { email: cfg.email, displayName: cfg.displayName, aliases: cfg.aliases },
        tickMs: deps.tickMs ?? 0,
        // Demo accounts carry a persona → seed their rich, persona-specific inbox; legacy dev mocks
        // (no persona) fall back to MockProvider's built-in buildSeed() storyline.
        seed: cfg.demoPersona ? seedFor(cfg.demoPersona) : undefined
      })
    case 'google':
      return new GmailProvider(cfg, deps)
    case 'microsoft':
      return new GraphProvider(cfg, deps)
  }
}

/** Owns provider instances (singletons per account) and ensures account rows exist. */
export class ProviderRegistry {
  private providers = new Map<string, MailProvider>()

  constructor(
    private repos: Repositories,
    private deps: ProviderDeps,
    private mode: 'mock' | 'real'
  ) {}

  /** 'mock' | 'real' — lets the account-add path pick mock-* vs real provider kinds. */
  get providerMode(): 'mock' | 'real' {
    return this.mode
  }

  accountConfigs(): MailAccountConfig[] {
    if (this.mode === 'mock') return [MOCK_GOOGLE_ACCOUNT, MOCK_MICROSOFT_ACCOUNT]
    return this.repos.accounts
      .list()
      // Real mode: keep every real account PLUS user-created demo accounts (a mock-* kind tagged with a
      // persona). Only the legacy hardcoded dev mocks (mock kind, no persona) are dropped.
      .filter((a) => !isMock(a.kind) || a.demoPersona != null)
      .map((a) => ({
        id: a.id,
        kind: a.kind,
        email: a.email,
        displayName: a.displayName,
        aliases: a.aliases,
        demoPersona: a.demoPersona ?? undefined
      }))
  }

  ensureAccountRows(): void {
    for (const cfg of this.accountConfigs()) {
      if (!this.repos.accounts.get(cfg.id)) {
        this.repos.accounts.upsert({
          id: cfg.id,
          kind: cfg.kind,
          family: familyOf(cfg.kind),
          email: cfg.email,
          displayName: cfg.displayName,
          aliases: cfg.aliases,
          signature: null,
          createdAt: Date.now(),
          demoPersona: cfg.demoPersona ?? null
        })
      }
    }
  }

  get(cfg: MailAccountConfig): MailProvider {
    let p = this.providers.get(cfg.id)
    if (!p) {
      p = createMailProvider(cfg, this.deps)
      this.providers.set(cfg.id, p)
    }
    return p
  }

  /**
   * Construct (and cache) the provider for an account that may not yet exist in the DB or have
   * tokens — the account-add path calls `.signIn()` on the result. Provider-agnostic: no caller
   * ever downcasts to GmailProvider/GraphProvider. Reuses the same singleton as get()/all() so a
   * subsequent sync picks up the freshly signed-in instance.
   */
  providerFor(cfg: MailAccountConfig): MailProvider {
    return this.get(cfg)
  }

  all(): Array<{ cfg: MailAccountConfig; provider: MailProvider }> {
    return this.accountConfigs().map((cfg) => ({ cfg, provider: this.get(cfg) }))
  }

  /** Dispose and forget a single account's provider instance (used by account removal). */
  remove(accountId: AccountId): void {
    const p = this.providers.get(accountId)
    if (p) {
      p.dispose()
      this.providers.delete(accountId)
    }
  }

  disposeAll(): void {
    for (const p of this.providers.values()) p.dispose()
    this.providers.clear()
  }
}
