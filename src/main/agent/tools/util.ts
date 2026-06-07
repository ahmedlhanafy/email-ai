// src/main/agent/tools/util.ts — citation/date helpers + read-tool constants, moved verbatim
// out of agent-service.ts so both the read tools and the runtime can share them.
import type { AgentCitation } from '@shared/domain/agent'
import type { Message } from '@shared/domain/model'
import type { BriefItem } from '@shared/domain/brief'

/** Per-message body cap when assembling read_thread context (chars). */
export const READ_MSG_CHARS = 1500
/** How many of the most-recent messages read_thread includes. */
export const READ_RECENT = 6
/** Default + ceiling for search_mail result counts. */
export const SEARCH_LIMIT_DEFAULT = 20
export const SEARCH_LIMIT_MAX = 50
/** Max length of a citation preview snippet (chars). */
export const CITATION_SNIPPET_CAP = 200

/** Build an AgentCitation from a real retrieved message, including a short preview snippet. */
export function toCitation(m: Message): AgentCitation {
  const snippet = (m.snippet || m.bodyText || '').replace(/\s+/g, ' ').trim().slice(0, CITATION_SNIPPET_CAP)
  return {
    messageId: m.id,
    threadId: m.threadId,
    subject: m.subject,
    from: m.from.name || m.from.email,
    date: m.date,
    ...(snippet ? { snippet } : {})
  }
}

/** Build an AgentCitation from a brief item (its threadId/messageId anchor a real message). */
export function briefItemToCitation(it: BriefItem): AgentCitation {
  return {
    messageId: it.messageId,
    threadId: it.threadId,
    subject: it.title,
    from: it.fromName,
    date: it.waitingSince
  }
}

/** De-dupe citations by messageId, preserving first-seen order. */
export function dedupeCitations(citations: AgentCitation[]): AgentCitation[] {
  const seen = new Set<string>()
  const out: AgentCitation[] = []
  for (const c of citations) {
    if (seen.has(c.messageId)) continue
    seen.add(c.messageId)
    out.push(c)
  }
  return out
}

/** Compact ISO-ish date for observations/labels. */
export function isoDate(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : 'unknown'
}
