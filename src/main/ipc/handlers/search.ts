import type { AppContainer } from '../../core/service-container'

export function registerSearchHandlers(c: AppContainer): void {
  c.registry.handle('search:query', ({ query, limit, accountIds }) =>
    c.search.hybrid(query, { limit, accountIds })
  )
}
