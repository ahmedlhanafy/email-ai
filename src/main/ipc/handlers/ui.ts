// src/main/ipc/handlers/ui.ts — grounded UI-action side effects behind the contextual-actions feature:
// open a body link in the OS browser (ui:openExternal), and hand a message's .ics invite to the OS
// calendar (ui:addToCalendar). These run trusted side effects, so each one re-validates its input here
// and never throws to the UI — failures return { ok: false } (the IpcResult wrapper still carries the
// thrown-error path for callers that want it, but these handlers swallow expected failures and answer
// with a plain boolean).
import { shell, app } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppContainer } from '../../core/service-container'

/**
 * Allow http(s) links and mailto: (the latter only composes a pre-filled email in the user's mail
 * client — used by mailto unsubscribe opt-outs). tel:/javascript:/data:/file: and friends are rejected
 * before they reach the OS.
 */
function isOpenableUrl(url: string): boolean {
  return /^(https?|mailto):/i.test(url.trim())
}

export function registerUiHandlers(c: AppContainer): void {
  const repos = c.repos

  // Open an external link in the user's default browser. Anything that isn't http(s) is refused.
  c.registry.handle('ui:openExternal', async ({ url }) => {
    if (!isOpenableUrl(url)) return { ok: false }
    try {
      await shell.openExternal(url.trim())
      return { ok: true }
    } catch (err) {
      c.logger.warn('ui:openExternal failed', err)
      return { ok: false }
    }
  })

  // Resolve a message's calendar attachment, write the bytes to a temp .ics file, and hand it to the OS
  // calendar app (shell.openPath). Mirrors mail:getAttachment's provider/attachment resolution.
  c.registry.handle('ui:addToCalendar', async ({ messageId, attachmentId }) => {
    try {
      const resolved = repos.messages.resolveAttachment(messageId, attachmentId)
      if (!resolved) return { ok: false }
      const cfg = c.providers.accountConfigs().find((a) => a.id === resolved.accountId)
      if (!cfg) return { ok: false }
      const provider = c.providers.get(cfg)
      const att = await provider.getAttachment(resolved.providerId, attachmentId)

      // Land the invite under a stable, sanitized name so re-adding the same invite reuses the file.
      const safe = att.filename.replace(/[^\w.\-]+/g, '_') || 'invite'
      const name = /\.ics$/i.test(safe) ? safe : `${safe}.ics`
      const path = join(app.getPath('temp'), `email-ai-${attachmentId}-${name}`)
      await writeFile(path, Buffer.from(att.data, 'base64'))

      // openPath resolves with '' on success and a non-empty error string on failure.
      const err = await shell.openPath(path)
      if (err) {
        c.logger.warn('ui:addToCalendar openPath failed', err)
        return { ok: false }
      }
      return { ok: true }
    } catch (err) {
      c.logger.warn('ui:addToCalendar failed', err)
      return { ok: false }
    }
  })

  // Execute a batch unsubscribe: only RFC 8058 one-click opt-outs are auto-submitted here; everything
  // else comes back as a link/mailto the renderer hands to the user. Never throws to the UI.
  c.registry.handle('unsubscribe:execute', async ({ messageIds }) => {
    try {
      const results = await c.unsubscribe.execute(messageIds)
      return { results }
    } catch (err) {
      c.logger.warn('unsubscribe:execute failed', err)
      return { results: [] }
    }
  })
}
