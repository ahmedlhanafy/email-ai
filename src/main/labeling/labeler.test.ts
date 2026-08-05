import { describe, expect, it, vi } from 'vitest'
import { asLabelId, asMessageId, asThreadId } from '@shared/domain/ids'
import type { Message } from '@shared/domain/model'
import type { AIService } from '../ai/types'
import type { EventBus } from '../core/event-bus'
import type { Logger } from '../core/logger'
import type { Repositories } from '../storage/repositories'
import { Labeler } from './labeler'

describe('Labeler background draining', () => {
  it('gives Electron a macrotask turn between synchronous heuristic batches', async () => {
    const ids = Array.from({ length: 41 }, (_, i) => asMessageId(`message-${i}`))
    const assigned = vi.fn()
    const repos = {
      messages: {
        listUnlabeled: vi.fn(() => ids),
        get: vi.fn((id) =>
          ({
            id,
            threadId: asThreadId(`thread-${id}`),
            date: Date.now(),
            from: { email: 'sender@example.com' },
            subject: 'Hello',
            bodyText: 'A short message',
            labels: []
          }) as unknown as Message
        )
      },
      labels: {
        listAiLabels: vi.fn(() => [
          {
            id: asLabelId('other-label'),
            name: 'Other',
            description: 'Fallback',
            color: '#999999',
            sortOrder: 0,
            builtin: true
          }
        ]),
        assignAiCategory: assigned
      },
      tx: <T>(fn: () => T): T => fn()
    } as unknown as Repositories
    const bus = { emit: vi.fn() } as unknown as EventBus
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      child: vi.fn()
    } as unknown as Logger
    const labeler = new Labeler(repos, {} as AIService, bus, logger, { useLLM: false })

    let eventLoopTurnRan = false
    const eventLoopTurn = new Promise<void>((resolve) => {
      setImmediate(() => {
        eventLoopTurnRan = true
        resolve()
      })
    })

    await labeler.backfillUnlabeled()

    expect(eventLoopTurnRan).toBe(true)
    expect(assigned).toHaveBeenCalledTimes(ids.length)
    const progress = vi.mocked(bus.emit).mock.calls.filter(([channel]) => channel === 'labels:assigned')
    expect(progress).toHaveLength(3)
    expect(progress.reduce((total, [, payload]) => total + (payload as { count: number }).count, 0)).toBe(
      ids.length
    )
    await eventLoopTurn
  })
})
