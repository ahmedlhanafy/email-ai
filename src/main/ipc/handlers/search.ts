import type { ServiceContainer } from '../../core/service-container'

export function registerSearchHandlers(c: ServiceContainer): void {
  c.registry.handle('search:query', ({ query, limit, accountIds }) =>
    c.search!.hybrid(query, { limit, accountIds })
  )
}
