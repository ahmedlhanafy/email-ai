import log from 'electron-log/main'

export type Logger = {
  debug: (...args: unknown[]) => void
  info: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
  child: (scope: string) => Logger
}

let initialized = false

function init(): void {
  if (initialized) return
  initialized = true
  try {
    log.initialize()
  } catch {
    // ignore double-init
  }
}

export function createLogger(scope: string): Logger {
  init()
  const prefix = `[${scope}]`
  return {
    debug: (...a) => log.debug(prefix, ...a),
    info: (...a) => log.info(prefix, ...a),
    warn: (...a) => log.warn(prefix, ...a),
    error: (...a) => log.error(prefix, ...a),
    child: (sub) => createLogger(`${scope}:${sub}`)
  }
}
