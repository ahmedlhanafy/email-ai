import { describe, expect, it, vi } from 'vitest'
import { asAccountId } from '@shared/domain/ids'
import type { SyncStatus } from '@shared/domain/events'
import type { Logger } from '../core/logger'
import type { EventBus } from '../core/event-bus'
import type { MailProvider } from '../providers/types'
import { asCursor } from '../providers/types'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { Repositories } from '../storage/repositories'
import { ProviderError } from '../providers/retry'
import { SyncManager } from './sync-manager'

describe('SyncManager account reauthentication', () => {
  it('clears the auth breaker and terminal status so the immediate retry can run', async () => {
    const accountId = asAccountId('account-1')
    const state = {
      accountId,
      cursor: 'cursor-1',
      phase: 'incremental',
      pageToken: null,
      lastSyncedAt: null,
      mailboxVersion: 0
    }
    const statuses: SyncStatus[] = []

    const repos = {
      syncState: {
        get: vi.fn(() => ({ ...state })),
        save: vi.fn((_accountId, patch: Partial<typeof state>) => {
          Object.assign(state, patch, { lastSyncedAt: Date.now() })
          return state.mailboxVersion
        })
      },
      db: {
        prepare: vi.fn(() => ({
          pluck: vi.fn().mockReturnThis(),
          get: vi.fn(() => 0)
        }))
      },
      pendingWrites: {},
      tx: <T>(fn: () => T): T => fn()
    } as unknown as Repositories
    const providers = {
      accountConfigs: () => [
        {
          id: accountId,
          kind: 'google',
          email: 'person@example.com',
          displayName: 'Person',
          aliases: ['person@example.com']
        }
      ]
    } as unknown as ProviderRegistry
    const bus = {
      emit: vi.fn((channel: string, payload: SyncStatus) => {
        if (channel === 'sync:status') statuses.push(payload)
      })
    } as unknown as EventBus
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      child: vi.fn()
    } as unknown as Logger

    const changesSince = vi
      .fn()
      .mockRejectedValueOnce(new ProviderError('auth', 'invalid_grant', 401, null))
      .mockResolvedValueOnce({ changes: [], cursor: asCursor('cursor-2') })
    const provider = { changesSince } as unknown as MailProvider
    const manager = new SyncManager(repos, providers, bus, logger)

    await manager.syncAccount(accountId, provider)
    expect(state.phase).toBe('auth_error')

    manager.accountReauthenticated(accountId)
    expect(state.phase).toBe('incremental')
    expect(statuses.at(-1)?.phase).toBe('incremental')

    await manager.syncAccount(accountId, provider)
    expect(changesSince).toHaveBeenCalledTimes(2)
    expect(state.cursor).toBe('cursor-2')
  })
})
