import type { Logger } from './logger'

type TimerHandle = ReturnType<typeof setInterval>

interface RegisteredTimer {
  id: string
  intervalMs: number
  fn: () => void | Promise<void>
  handle: TimerHandle | null
}

/**
 * One generic timer service for the whole app. Sync and heartbeat register here instead of
 * spinning up their own setInterval, so suspend/resume and quit can pause/flush in one place.
 */
export class Scheduler {
  private timers = new Map<string, RegisteredTimer>()
  private paused = false

  constructor(private log: Logger) {}

  every(id: string, intervalMs: number, fn: () => void | Promise<void>): void {
    this.cancel(id)
    const timer: RegisteredTimer = { id, intervalMs, fn, handle: null }
    this.timers.set(id, timer)
    if (!this.paused) this.arm(timer)
    this.log.debug(`registered timer "${id}" @ ${intervalMs}ms`)
  }

  private arm(timer: RegisteredTimer): void {
    timer.handle = setInterval(() => {
      void Promise.resolve(timer.fn()).catch((e) =>
        this.log.error(`timer "${timer.id}" threw`, e)
      )
    }, timer.intervalMs)
  }

  cancel(id: string): void {
    const t = this.timers.get(id)
    if (t?.handle) clearInterval(t.handle)
    this.timers.delete(id)
  }

  pauseAll(): void {
    this.paused = true
    for (const t of this.timers.values()) {
      if (t.handle) clearInterval(t.handle)
      t.handle = null
    }
  }

  resumeAll(): void {
    if (!this.paused) return
    this.paused = false
    for (const t of this.timers.values()) this.arm(t)
  }

  disposeAll(): void {
    for (const id of [...this.timers.keys()]) this.cancel(id)
  }
}
