import type { AppContainer } from '../../core/service-container'

/** Phase 5/6 handlers: natural-language ask, catch-me-up, reminders + nudges. */
export function registerFeatureHandlers(c: AppContainer): void {
  // ---- ask ----
  c.registry.handle('ask:query', ({ question, accountIds }) => c.nlQuery.ask(question, accountIds))

  // ---- catch-me-up ----
  c.registry.handle('catchup:get', ({ accountIds, sinceHours }) =>
    c.catchUp.getDigest({ accountIds, sinceHours })
  )

  // ---- reminders ----
  c.registry.handle('reminders:list', () => c.heartbeat.listReminders())
  c.registry.handle('reminders:create', ({ title, dueAt, kind, note, messageId, threadId }) =>
    c.heartbeat.createReminder({ title, dueAt, kind, note, messageId, threadId })
  )
  c.registry.handle('reminders:complete', ({ id }) => {
    c.heartbeat.completeReminder(id)
    return { ok: true as const }
  })
  c.registry.handle('reminders:snooze', ({ id, untilMs }) => {
    c.heartbeat.snoozeReminder(id, untilMs)
    return { ok: true as const }
  })

  // ---- nudges ----
  c.registry.handle('nudges:list', () => c.heartbeat.listNudges())
  c.registry.handle('nudges:dismiss', ({ id }) => {
    c.heartbeat.dismissNudge(id)
    return { ok: true as const }
  })

  // ---- snooze ----
  c.registry.handle('mail:snoozeThread', ({ threadId, untilMs }) => {
    c.snooze.snooze(threadId, untilMs)
    return { ok: true as const }
  })
  c.registry.handle('mail:unsnooze', ({ threadId }) => {
    c.snooze.unsnooze(threadId)
    return { ok: true as const }
  })
}
