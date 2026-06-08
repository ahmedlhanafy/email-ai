// Executor for the unsubscriber sub-agent. Only RFC 8058 one-click opt-outs are auto-submitted
// (a single idempotent POST); every other method (plain https link, mailto:) is handed back to the
// user to open/send themselves — we never auto-GET a link (may be a tracking pixel / non-idempotent)
// and never auto-send a mailto.

import type { AccountId, MessageId, ProviderMessageId } from '@shared/domain/ids'
import type { UnsubscribeResult, UnsubscribeInfo } from '@shared/domain/model'
import type { Repositories } from '../storage/repositories'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { Logger } from '../core/logger'

/** Timeout (ms) for the one-click opt-out POST. */
const ONE_CLICK_TIMEOUT_MS = 10_000

export class UnsubscribeService {
  constructor(private deps: { repos: Repositories; providers: ProviderRegistry; logger: Logger }) {}

  /**
   * Re-fetch a message's live List-Unsubscribe header from its provider so we can recover the RFC 8058
   * `oneClick` flag (not stored for older mail). On success the fresher info is persisted. Best-effort:
   * any failure returns undefined and the caller falls back to the stored (body-scraped) info.
   */
  private async refetchHeader(
    accountId: AccountId,
    providerId: ProviderMessageId,
    messageId: MessageId
  ): Promise<UnsubscribeInfo | undefined> {
    try {
      const cfg = this.deps.providers.accountConfigs().find((c) => c.id === accountId)
      if (!cfg) return undefined
      const fresh = await this.deps.providers.get(cfg).getUnsubscribe(providerId)
      if (fresh && (fresh.httpUrl || fresh.mailto)) {
        try {
          this.deps.repos.messages.setUnsubscribe(messageId, fresh)
        } catch {
          /* persistence is best-effort */
        }
        return fresh
      }
    } catch (err) {
      this.deps.logger.warn('unsubscribe header re-fetch failed', { messageId, err })
    }
    return undefined
  }

  /**
   * Attempt to opt out of each message's mailing list. Runs with bounded concurrency (each item does a
   * provider header re-fetch + maybe a one-click POST, so a big batch would be slow sequentially) and
   * returns one result per input id, IN INPUT ORDER. Never throws: per-item failures are caught and
   * returned as a non-ok result.
   */
  async execute(messageIds: MessageId[]): Promise<UnsubscribeResult[]> {
    const CONCURRENCY = 6
    const results: UnsubscribeResult[] = new Array(messageIds.length)
    let next = 0
    const worker = async (): Promise<void> => {
      for (let i = next++; i < messageIds.length; i = next++) {
        results[i] = await this.executeOne(messageIds[i])
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, messageIds.length) }, () => worker())
    )
    return results
  }

  private async executeOne(id: MessageId): Promise<UnsubscribeResult> {
    const message = this.deps.repos.messages.get(id)
    const sender = message?.from.name || message?.from.email || 'Unknown'

    if (!message) {
      return { messageId: id, sender, method: 'none', ok: false, detail: 'Message not found.' }
    }

    // Prefer the LIVE List-Unsubscribe header (re-fetched from the provider): it carries the RFC 8058
    // `oneClick` flag that lets us opt out with a silent POST — no web page. Fall back to whatever was
    // stored during the scan (typically a body-scraped link, oneClick:false) when the header is absent.
    const info: UnsubscribeInfo | undefined =
      (await this.refetchHeader(message.accountId, message.providerId, id)) ?? message.unsubscribe
    if (!info) {
      return {
        messageId: id,
        sender,
        method: 'none',
        ok: false,
        detail: 'No unsubscribe link found.'
      }
    }

    // RFC 8058 one-click: a single idempotent POST we can safely submit on the user's behalf.
    if (info.oneClick && info.httpUrl) {
      return await this.oneClick(id, sender, info.httpUrl)
    }

    // Plain https link: hand to the user — a GET could be a tracking pixel or otherwise non-idempotent.
    if (info.httpUrl) {
      return {
        messageId: id,
        sender,
        method: 'link',
        ok: false,
        url: info.httpUrl,
        detail: 'Open this link to finish unsubscribing.'
      }
    }

    // mailto: hand a pre-filled message back to the user; never auto-send.
    if (info.mailto) {
      return {
        messageId: id,
        sender,
        method: 'mailto',
        ok: false,
        url: buildMailtoUrl(info),
        detail: 'Send the prepared email to opt out.'
      }
    }

    return {
      messageId: id,
      sender,
      method: 'none',
      ok: false,
      detail: 'No unsubscribe link found.'
    }
  }

  private async oneClick(
    id: MessageId,
    sender: string,
    httpUrl: string
  ): Promise<UnsubscribeResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), ONE_CLICK_TIMEOUT_MS)
    try {
      const res = await fetch(httpUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
        redirect: 'follow',
        signal: controller.signal
      })
      if (res.ok) {
        return {
          messageId: id,
          sender,
          method: 'one-click',
          ok: true,
          detail: 'Submitted one-click opt-out.'
        }
      }
      this.deps.logger.warn('one-click opt-out non-ok', { id, sender, status: res.status })
    } catch (err) {
      this.deps.logger.warn('one-click opt-out failed', { id, sender, err })
    } finally {
      clearTimeout(timer)
    }
    return {
      messageId: id,
      sender,
      method: 'link',
      ok: false,
      url: httpUrl,
      detail: 'One-click failed — open the link to finish unsubscribing.'
    }
  }
}

/** Build a `mailto:` URL with URL-encoded subject/body query parts from the parsed unsubscribe info. */
function buildMailtoUrl(info: UnsubscribeInfo): string {
  const params: string[] = []
  if (info.mailtoSubject) params.push(`subject=${encodeURIComponent(info.mailtoSubject)}`)
  if (info.mailtoBody) params.push(`body=${encodeURIComponent(info.mailtoBody)}`)
  const query = params.length ? `?${params.join('&')}` : ''
  return `mailto:${info.mailto}${query}`
}
