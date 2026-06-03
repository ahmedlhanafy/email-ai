import type { Logger } from '../core/logger'

export interface CheckResult {
  name: string
  ok: boolean
  detail?: string
}

export class Suite {
  readonly results: CheckResult[] = []
  constructor(
    readonly name: string,
    private log: Logger
  ) {}

  async check(name: string, fn: () => void | Promise<void>): Promise<void> {
    try {
      await fn()
      this.results.push({ name, ok: true })
      this.log.info(`  ✓ ${name}`)
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      this.results.push({ name, ok: false, detail })
      this.log.error(`  ✗ ${name} — ${detail}`)
    }
  }

  get passed(): boolean {
    return this.results.every((r) => r.ok)
  }
}

export function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

export function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) throw new Error(`${msg} (expected ${String(expected)}, got ${String(actual)})`)
}
