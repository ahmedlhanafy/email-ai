import type { AppContainer } from '../../core/service-container'
import { fingerprint } from '../../sync/echo-reconciler'

export function registerMailHandlers(c: AppContainer): void {
  const repos = c.repos

  c.registry.handle('mail:listAccounts', () => repos.accounts.list())

  c.registry.handle('mail:listThreads', ({ accountIds, limit, offset, folder, snoozed }) =>
    repos.threads.list({ accountIds, limit, offset, folder, snoozed })
  )

  c.registry.handle('mail:getThread', ({ threadId }) => {
    const thread = repos.threads.get(threadId)
    if (!thread) throw new Error('thread not found')
    return { thread, messages: repos.messages.listByThread(threadId) }
  })

  c.registry.handle('mail:listLabels', () => repos.labels.listAll())

  c.registry.handle('mail:getAttachment', async ({ messageId, attachmentId }) => {
    const resolved = repos.messages.resolveAttachment(messageId, attachmentId)
    if (!resolved) throw new Error('attachment not found')
    const cfg = c.providers.accountConfigs().find((a) => a.id === resolved.accountId)
    if (!cfg) throw new Error('account not found for attachment')
    const provider = c.providers.get(cfg)
    return provider.getAttachment(resolved.providerId, attachmentId)
  })

  c.registry.handle('mail:setFlags', ({ messageId, isRead, isStarred }) => {
    repos.messages.setFlags(messageId, { isRead, isStarred })
    const msg = repos.messages.get(messageId)
    if (msg) {
      const cfg = c.providers.accountConfigs().find((a) => a.id === msg.accountId)
      if (cfg) {
        const provider = c.providers.get(cfg)
        if (isRead !== undefined) {
          c.sync.echo.recordLocalWrite(fingerprint(msg.accountId, msg.providerId, 'isRead', String(isRead)))
        }
        if (isStarred !== undefined) {
          c.sync.echo.recordLocalWrite(
            fingerprint(msg.accountId, msg.providerId, 'isStarred', String(isStarred))
          )
        }
        void provider.setFlags(msg.providerId, { isRead, isStarred }).catch((e) =>
          c.logger.warn('write-back setFlags failed', e)
        )
      }
    }
    return { ok: true as const }
  })

  c.registry.handle('mail:assignLabel', ({ messageId, labelId }) => {
    repos.labels.assign(messageId, labelId, 'manual')
    return { ok: true as const }
  })

  c.registry.handle('mail:removeLabel', ({ messageId, labelId }) => {
    repos.labels.remove(messageId, labelId)
    return { ok: true as const }
  })

  c.registry.handle('labels:create', ({ name, color }) => {
    const id = repos.labels.ensureLabel({
      accountId: null,
      name: name.trim(),
      kind: 'user',
      color: color ?? '#7d8590'
    })
    const label = repos.labels.listAll().find((l) => l.id === id)
    if (!label) throw new Error('failed to create label')
    return label
  })
}
