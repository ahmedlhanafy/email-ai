import { describe, expect, it, vi } from 'vitest'
import type { Logger } from '../core/logger'
import { createStreamingRuns } from './streaming-run'

describe('createStreamingRuns', () => {
  it('returns the run ID before starting a producer that can emit synchronously', async () => {
    const logger = { error: vi.fn() } as unknown as Logger
    const runs = createStreamingRuns(logger)
    let started = false

    const result = runs.start(
      'test',
      async () => {
        started = true
      },
      vi.fn()
    )

    expect(result.runId).toEqual(expect.any(String))
    expect(started).toBe(false)

    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(started).toBe(true)
  })
})
