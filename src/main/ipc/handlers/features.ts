import type { AppContainer } from '../../core/service-container'

/** Phase 5/6 handlers: natural-language ask, catch-me-up, reminders + nudges. */
export function registerFeatureHandlers(c: AppContainer): void {
  // ---- catch-me-up ----
  c.registry.handle('catchup:get', ({ accountIds, sinceHours }) =>
    c.catchUp.getDigest({ accountIds, sinceHours })
  )

  // ---- briefing mode ----
  c.registry.handle('brief:get', ({ accountIds }) => c.brief.getBrief({ accountIds }))
  // Persist a dismissal keyed by thread + anchor message; the brief suppresses it until a newer message arrives.
  c.registry.handle('brief:dismiss', ({ threadId, messageId }) => {
    c.brief.dismiss(threadId, messageId)
    return { ok: true as const }
  })
  c.registry.handle('brief:undismiss', ({ threadId }) => {
    c.brief.undismiss(threadId)
    return { ok: true as const }
  })

  // ---- email decomposition (Companion cards) ----
  c.registry.handle('email:decompose', ({ threadId }) => c.decompose.decompose(threadId))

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
  c.registry.handle('nudges:refresh', () => {
    // Run the detectors now (not just on the scheduler tick) so Refresh surfaces freshly-arrived
    // action-needed mail / newly-due reminders, then return the recomputed active set.
    c.heartbeat.runDetectorsOnce()
    return c.heartbeat.listNudges()
  })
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
