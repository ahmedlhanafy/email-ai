import type { AppContainer } from '../../core/service-container'

/**
 * Companion session IPC: persisted agent conversations + their manual groups (the Companion tab's
 * ChatGPT/Claude-style sessions sidebar). Reads are transcript-less summaries (plus the open session's
 * full transcript on demand); every mutation emits 'sessions:updated' so the renderer re-reads. The
 * live run loop separately appends streamed events to a session's transcript (see agent.ts).
 */
export function registerSessionHandlers(c: AppContainer): void {
  // ---- sessions ----
  c.registry.handle('sessions:list', () => ({
    sessions: c.repos.sessions.listSessions(),
    groups: c.repos.sessions.listGroups()
  }))

  c.registry.handle('sessions:get', ({ id }) => c.repos.sessions.getSession(id))

  c.registry.handle('sessions:create', ({ title, goal, groupId }) => {
    const session = c.repos.sessions.create({ title, goal, groupId })
    c.bus.emit('sessions:updated', { id: session.id })
    return session
  })

  c.registry.handle('sessions:rename', ({ id, title }) => {
    c.repos.sessions.renameSession(id, title)
    c.bus.emit('sessions:updated', { id })
    return { ok: true as const }
  })

  c.registry.handle('sessions:delete', ({ id }) => {
    c.repos.sessions.deleteSession(id)
    c.bus.emit('sessions:updated', { id })
    return { ok: true as const }
  })

  c.registry.handle('sessions:move', ({ id, groupId }) => {
    c.repos.sessions.moveSession(id, groupId)
    c.bus.emit('sessions:updated', { id })
    return { ok: true as const }
  })

  // ---- manual groups ----
  c.registry.handle('sessionGroups:create', ({ name }) => {
    const group = c.repos.sessions.createGroup(name)
    c.bus.emit('sessions:updated', { id: group.id })
    return group
  })

  c.registry.handle('sessionGroups:rename', ({ id, name }) => {
    c.repos.sessions.renameGroup(id, name)
    c.bus.emit('sessions:updated', { id })
    return { ok: true as const }
  })

  c.registry.handle('sessionGroups:delete', ({ id }) => {
    c.repos.sessions.deleteGroup(id)
    c.bus.emit('sessions:updated', { id })
    return { ok: true as const }
  })
}
