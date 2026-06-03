import type { AppContainer } from '../../core/service-container'
import type { MessageId } from '@shared/domain/ids'
import type { SendInput } from '../../providers/types'
import type { Repositories } from '../../storage/repositories'

/**
 * Resolve the reply-threading fields a provider needs (In-Reply-To / References / provider thread
 * id) from the canonical message being replied to. Returns the partial SendInput to merge in.
 * No-op (returns {}) when there's no reply target or it can't be resolved.
 */
function resolveReplyContext(
  repos: Repositories,
  inReplyToMessageId: MessageId | null | undefined
): Pick<SendInput, 'inReplyToMessageId' | 'inReplyToInternetMessageId' | 'inReplyToThreadId'> {
  if (!inReplyToMessageId) return {}
  const parent = repos.messages.get(inReplyToMessageId)
  if (!parent) return {}
  const providerThreadId = repos.threads.providerThreadId(parent.threadId)
  return {
    inReplyToMessageId,
    inReplyToInternetMessageId: parent.internetMessageId ?? undefined,
    inReplyToThreadId: providerThreadId ?? undefined
  }
}

export function registerComposeHandlers(c: AppContainer): void {
  const repos = c.repos

  c.registry.handle('mail:send', async ({ accountId, draftId, inReplyToMessageId, ...rest }) => {
    const reply = resolveReplyContext(repos, inReplyToMessageId)
    const payload: SendInput = {
      to: rest.to,
      cc: rest.cc,
      bcc: rest.bcc,
      subject: rest.subject,
      bodyText: rest.bodyText,
      bodyHtml: rest.bodyHtml ?? undefined,
      attachments: rest.attachments,
      from: rest.from,
      ...reply
    }
    repos.outbox.enqueue({ accountId, draftId: draftId ?? null, payload })
    // Drain immediately so a queued send goes out without waiting for the scheduler tick.
    void c.outbox.drain().catch((e) => c.logger.warn('outbox drain failed', e))
    return { ok: true as const }
  })

  c.registry.handle('mail:saveDraft', async (req) => {
    const draft = repos.drafts.upsert({
      id: req.draftId,
      accountId: req.accountId,
      mode: req.mode,
      threadId: req.threadId ?? null,
      inReplyToMessageId: req.inReplyToMessageId ?? null,
      to: req.to,
      cc: req.cc,
      bcc: req.bcc,
      subject: req.subject,
      bodyText: req.bodyText,
      bodyHtml: req.bodyHtml ?? null,
      attachments: req.attachments?.map((a, i) => ({
        id: `att-${i}`,
        filename: a.filename,
        mimeType: a.mimeType,
        size: 0
      }))
    })

    // Best-effort provider sync of the draft (create once, then update in place). Failures keep the
    // local draft authoritative; we retry the provider on the next save.
    const cfg = c.providers.accountConfigs().find((a) => a.id === req.accountId)
    if (cfg) {
      const provider = c.providers.get(cfg)
      const reply = resolveReplyContext(repos, draft.inReplyToMessageId)
      const sendInput: SendInput = {
        to: draft.to,
        cc: draft.cc,
        bcc: draft.bcc,
        subject: draft.subject,
        bodyText: draft.bodyText,
        bodyHtml: draft.bodyHtml ?? undefined,
        ...reply
      }
      try {
        if (draft.providerDraftId) {
          await provider.updateDraft(draft.providerDraftId, sendInput)
        } else {
          const { providerDraftId } = await provider.createDraft(sendInput)
          // Persist ONLY the provider id back onto the same row. (A full upsert here would reset
          // cc/bcc/bodyHtml/attachments to their defaults, clobbering what we just saved.)
          repos.drafts.setProviderDraftId(draft.id, providerDraftId)
        }
      } catch (e) {
        c.logger.warn('draft provider sync failed', e)
      }
    }

    c.bus.emit('mail:draftsChanged', { accountId: req.accountId })
    const fresh = repos.drafts.get(draft.id)
    return fresh ?? draft
  })

  c.registry.handle('mail:listDrafts', ({ accountIds }) => {
    const ids = accountIds ?? repos.accounts.list().map((a) => a.id)
    return ids.flatMap((id) => repos.drafts.listByAccount(id))
  })

  c.registry.handle('mail:getDraft', ({ id }) => {
    const draft = repos.drafts.get(id)
    if (!draft) throw new Error('draft not found')
    return draft
  })

  c.registry.handle('mail:deleteDraft', async ({ id }) => {
    const draft = repos.drafts.get(id)
    if (draft) {
      if (draft.providerDraftId) {
        const cfg = c.providers.accountConfigs().find((a) => a.id === draft.accountId)
        if (cfg) {
          const provider = c.providers.get(cfg)
          await provider
            .deleteDraft(draft.providerDraftId)
            .catch((e) => c.logger.warn('provider deleteDraft failed', e))
        }
      }
      repos.drafts.delete(id)
      c.bus.emit('mail:draftsChanged', { accountId: draft.accountId })
    }
    return { ok: true as const }
  })
}
