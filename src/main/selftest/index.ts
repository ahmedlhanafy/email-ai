import type { ServiceContainer } from '../core/service-container'
import type { Suite } from './harness'
import { storageSuite } from './storage.suite'
import { syncSuite } from './sync.suite'
import { aiSuite } from './ai.suite'
import { searchSuite } from './search.suite'
import { featuresSuite } from './features.suite'

/**
 * Headless self-test harness. Run with `npx electron . --selftest [suite...]`.
 * Executes under the real Electron ABI so native modules (better-sqlite3, sqlite-vec) are
 * exercised exactly as in production. Returns true if all checks pass.
 */
export async function runSelfTests(c: ServiceContainer, only?: string[]): Promise<boolean> {
  const log = c.logger.child('selftest')
  const registry: Record<string, (c: ServiceContainer) => Promise<Suite>> = {
    storage: () => storageSuite(log),
    sync: () => syncSuite(c),
    ai: () => aiSuite(c),
    search: () => searchSuite(c),
    features: () => featuresSuite(c)
  }

  const names = only && only.length > 0 ? only : Object.keys(registry)
  const suites: Suite[] = []
  for (const name of names) {
    const make = registry[name]
    if (!make) {
      log.warn(`unknown suite "${name}"`)
      continue
    }
    log.info(`▶ suite: ${name}`)
    suites.push(await make(c))
  }

  let total = 0
  let failed = 0
  for (const s of suites) {
    for (const r of s.results) {
      total++
      if (!r.ok) failed++
    }
  }
  const allPassed = failed === 0
  log.info(`SELFTEST ${allPassed ? 'PASS' : 'FAIL'} — ${total - failed}/${total} checks passed`)
  return allPassed
}
