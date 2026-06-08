// src/main/agent/tools/unsubscribe-tools.ts — the unsubscriber sub-agent's read tool. find_newsletters
// pulls newsletter CANDIDATES in a recent window, resolves each sender's opt-out link (the parsed
// List-Unsubscribe header when present, else scraped from the stored HTML body), groups them by sender,
// and renders ONE multi-select checklist (one row per sender) with an "unsubscribe" bulk action. The
// checklist IS the surface — the agent narrates briefly and lets the user perform the opt-out from it.
//
// WHY the body fallback: the List-Unsubscribe header is only captured for mail synced AFTER that feature
// landed, so already-stored messages have an empty unsubscribe_json column. Most marketing mail still
// carries an unsubscribe link in its HTML body, so we scrape that and lazily backfill it onto the message
// (so the opt-out action can act on it later) — this makes the tool work on existing mail with no re-sync.
import { z } from 'zod'
import type { ChecklistItem, UiBlock } from '@shared/domain/ui-dsl'
import type { Message, UnsubscribeInfo } from '@shared/domain/model'
import { extractBodyUnsubscribe } from '../../extract/body-unsubscribe'
import type { ReadToolOutcome, Tool, ToolRunContext } from './types'

/** Most senders surfaced at once — keeps a wide window's checklist usable. */
const MAX_SENDERS = 60

/** Compact YYYY-MM-DD for a "latest" timestamp shown on each sender row. */
function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** One sender's most-recent unsubscribable message + how many we saw in the window. */
interface SenderGroup {
  latest: Message
  count: number
}

/**
 * Resolve a message's opt-out info: prefer the parsed List-Unsubscribe header; otherwise scrape the HTML
 * body and, if found, lazily backfill it onto the message so the later opt-out action can act on it.
 * Returns undefined when the message has no discoverable opt-out (so it's not a real newsletter row).
 */
function resolveUnsubscribe(ctx: ToolRunContext, m: Message): UnsubscribeInfo | undefined {
  if (m.unsubscribe && (m.unsubscribe.httpUrl || m.unsubscribe.mailto)) return m.unsubscribe
  const body = extractBodyUnsubscribe(m.bodyHtml)
  if (!body || (!body.httpUrl && !body.mailto)) return undefined
  const info: UnsubscribeInfo = { ...body, oneClick: false }
  // Best-effort backfill; a write failure must not break the scan.
  try {
    ctx.repos.messages.setUnsubscribe(m.id, info)
  } catch {
    /* ignore */
  }
  return info
}

/** find_newsletters: list senders with an opt-out in the last N days as a selectable checklist. */
function findNewsletters(ctx: ToolRunContext, sinceDays: number): ReadToolOutcome {
  const days = Math.min(Math.max(Math.trunc(sinceDays), 1), 365)
  const sinceMs = Date.now() - days * 86400000
  const candidates = ctx.repos.messages.listNewsletterCandidatesSince(sinceMs, ctx.accountIds)

  // Keep only messages with a real, resolvable opt-out (header or body link), dedup by sender email
  // (lowercased): keep the most-recent message per sender and count the rest.
  const groups = new Map<string, SenderGroup>()
  for (const m of candidates) {
    if (!resolveUnsubscribe(ctx, m)) continue
    const key = m.from.email.toLowerCase()
    const existing = groups.get(key)
    if (!existing) {
      groups.set(key, { latest: m, count: 1 })
    } else {
      existing.count += 1
      if (m.date > existing.latest.date) existing.latest = m
    }
  }

  if (groups.size === 0) {
    // Directive so the model can't read it as success — it must tell the user plainly that none were found.
    return {
      observation: `NO_NEWSLETTERS_FOUND: no messages with an unsubscribe option in the last ${days} days. Tell the user plainly that you found none and offer to widen the window. Do NOT claim you gathered any newsletters.`,
      citations: []
    }
  }

  // Sort by volume (count desc), then by the most-recent email (date desc); cap to keep the list usable.
  const sorted = [...groups.values()].sort(
    (a, b) => b.count - a.count || b.latest.date - a.latest.date
  )
  const shown = sorted.slice(0, MAX_SENDERS)

  const items: ChecklistItem[] = shown.map((g) => {
    const m = g.latest
    const name = m.from.name || m.from.email
    return {
      id: m.from.email,
      primary: name,
      secondary: `${g.count} email(s) · latest ${isoDate(m.date)}`,
      threadId: m.threadId,
      messageId: m.id,
      defaultSelected: true
    }
  })

  const checklist: UiBlock = {
    type: 'checklist',
    title: `Newsletters from the last ${days} days`,
    items,
    bulkActions: [{ kind: 'unsubscribe', label: 'Unsubscribe from selected' }]
  }

  const names = shown.slice(0, 3).map((g) => g.latest.from.name || g.latest.from.email)
  const more = sorted.length > shown.length ? ` (showing the top ${shown.length})` : ''
  const lead =
    sorted.length === 1
      ? `I found one newsletter you can opt out of, from ${names[0]}.`
      : `I found ${sorted.length} newsletters you can opt out of${more}, including ${names.join(', ')}.`

  return { observation: lead, citations: [], blocks: [checklist] }
}

export const FIND_NEWSLETTERS_TOOL: Tool = {
  name: 'find_newsletters',
  kind: 'read',
  description:
    'Find newsletters and mailing lists with an unsubscribe option from the last N days, grouped by ' +
    'sender, and render them as a multi-select checklist the user can batch-unsubscribe from.',
  inputSchema: {
    type: 'object',
    properties: {
      sinceDays: { type: 'integer', description: 'How far back to look, in days (1–365).' }
    },
    required: ['sinceDays']
  },
  zod: z.object({ sinceDays: z.number().int().min(1).max(365) }),
  run: async (ctx, input) => findNewsletters(ctx, input.sinceDays as number)
}

/** All unsubscriber tools, in advertised order. */
export const UNSUBSCRIBE_TOOLS: Tool[] = [FIND_NEWSLETTERS_TOOL]
