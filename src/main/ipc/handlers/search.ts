import type { AppContainer } from '../../core/service-container'

export function registerSearchHandlers(c: AppContainer): void {
  c.registry.handle('search:query', ({ query, limit, offset, accountIds }) =>
    c.search.search(query, { limit, offset, accountIds })
  )
}
