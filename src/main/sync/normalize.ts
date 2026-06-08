import type { AccountId } from '@shared/domain/ids'
import type { NormalizedMessage } from '../providers/types'
import type { UpsertMessageInput } from '../storage/repositories'

/** Provider-native NormalizedMessage -> canonical storage upsert input. */
export function toUpsertInput(accountId: AccountId, m: NormalizedMessage): UpsertMessageInput {
  return {
    accountId,
    providerId: m.providerId,
    providerThreadId: m.providerThreadId,
    internetMessageId: m.internetMessageId,
    from: m.from,
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    snippet: m.snippet,
    bodyText: m.bodyText,
    bodyHtml: m.bodyHtml,
    date: m.date,
    isRead: m.isRead,
    isStarred: m.isStarred,
    folder: m.folder,
    extraFolders: m.extraFolders,
    providerLabels: m.labels,
    attachments: m.attachments,
    ...(m.unsubscribe ? { unsubscribe: m.unsubscribe } : {})
  }
}
