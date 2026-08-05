// src/main/agent/tools/read-tools.ts — the 4 read tools (search_mail, read_thread, list_pending,
// draft_reply) as Tool objects. Each carries its zod schema, the JSON-schema/description verbatim from
// the old buildToolSchemas(), and a run() that ports the exact logic of the old AgentService methods.
import { z } from 'zod'
import { asThreadId } from '@shared/domain/ids'
import type { ThreadId } from '@shared/domain/ids'
import type { AgentCitation } from '@shared/domain/agent'
import type { BriefItem } from '@shared/domain/brief'
import type { ReadToolOutcome, Tool, ToolRunContext } from './types'
import { extractActions } from '../../extract/action-extractor'
import {
  READ_MSG_CHARS,
  READ_RECENT,
  SEARCH_LIMIT_DEFAULT,
  SEARCH_LIMIT_MAX,
  briefItemToCitation,
  isoDate,
  toCitation
} from './util'

/** search_mail: hybrid retrieval -> a compact numbered list + citations for each hit. */
async function searchMail(
  ctx: ToolRunContext,
  query: string,
  limit: number | undefined
): Promise<ReadToolOutcome> {
  const cap = Math.min(limit ?? SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX)
  const items = await ctx.search.hybrid(query, {
    limit: cap,
    ...(ctx.accountIds ? { accountIds: ctx.accountIds } : {})
  })
  if (items.length === 0) {
    return { observation: `No mail matched "${query}".`, citations: [] }
  }
  const citations: AgentCitation[] = []
  const lines: string[] = []
  items.forEach((it, i) => {
    const m = it.message
    const from = m.from.name || m.from.email
    citations.push(toCitation(m))
    lines.push(`${i + 1}. [${m.threadId}] "${m.subject}" — ${from}, ${isoDate(m.date)}`)
  })
  return { observation: `Top ${items.length} results for "${query}":\n${lines.join('\n')}`, citations }
}

/** read_thread: the most-recent messages (trimmed) as sender/date/body lines + their citations. */
function readThread(ctx: ToolRunContext, threadId: ThreadId): ReadToolOutcome {
  const all = ctx.repos.messages.listByThread(threadId, ctx.accountIds)
  if (all.length === 0) {
    return { observation: `Thread ${threadId} not found in the current account scope.`, citations: [] }
  }
  const recent = all.slice(-READ_RECENT)
  const citations = recent.map(toCitation)
  const blocks = recent.map((m) => {
    const from = m.from.name || m.from.email
    const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, READ_MSG_CHARS)
    // Surface the REAL extracted next-step links for this message so the agent can reference exact urls
    // when building grounded link/calendar actions. Keep urls intact — the agent needs them verbatim.
    const actions = extractActions(m)
      .slice(0, 3)
      .map((e) => `${e.action.label}${e.action.url ? ` <${e.action.url}>` : ''}`)
    const actionsLine = actions.length ? `\nActions: ${actions.join(', ')}` : ''
    return `From: ${from} (${isoDate(m.date)})\n${body}${actionsLine}`
  })
  const subject = recent[recent.length - 1].subject || '(no subject)'
  return {
    observation: `Thread "${subject}" (${recent.length} of ${all.length} messages):\n\n${blocks.join('\n\n---\n\n')}`,
    citations
  }
}

/** list_pending: summarize the shared grounded Brief without triggering a second synthesis call. */
async function listPending(ctx: ToolRunContext): Promise<ReadToolOutcome> {
  const result = await ctx.brief.getBrief({
    ...(ctx.accountIds ? { accountIds: ctx.accountIds } : {}),
    signal: ctx.signal,
    // The Agent will synthesize the observation itself; do not pay for a second Brief prose call.
    localOnly: true
  })
  if (!result.aiAvailable) return { observation: 'No AI brief available.', citations: [] }
  const b = result.brief
  const items: BriefItem[] = [...(b.hero ? [b.hero] : []), ...b.pending, ...b.awaiting]
  if (items.length === 0) {
    return { observation: `${b.lede}\n\nNothing is waiting on you right now.`, citations: [] }
  }
  const citations = items.map(briefItemToCitation)
  const heroLines = b.hero ? [`HERO: ${b.hero.title} — ${b.hero.fromName} [${b.hero.threadId}]`] : []
  const pendingLines = b.pending.map((it) => `PENDING: ${it.title} — ${it.fromName} [${it.threadId}]`)
  const awaitingLines = b.awaiting.map((it) => `AWAITING: ${it.title} — ${it.fromName} [${it.threadId}]`)
  const lines = [...heroLines, ...pendingLines, ...awaitingLines]
  return { observation: `${b.lede}\n\n${lines.join('\n')}`, citations }
}

/** draft_reply: stream a draft via SmartReply, emit a 'draft' event, return the body as observation. */
async function draftReply(
  ctx: ToolRunContext,
  threadId: ThreadId,
  instruction: string | undefined
): Promise<ReadToolOutcome> {
  const { text } = await ctx.smartReply.draftReplyStream(threadId, () => {}, instruction, ctx.signal)
  const last = ctx.repos.messages.listByThread(threadId).at(-1)
  const subject = last?.subject || '(no subject)'
  if (!text.trim()) return { observation: 'Could not draft a reply for that thread.', citations: [] }
  ctx.emit({ type: 'draft', threadId, subject, body: text, agentId: ctx.agentId })
  // Cite the thread we drafted to, so the referenced email surfaces as a card like every other read
  // tool. Without this, draft_reply was the one email-referencing tool that emitted no citation.
  const citations = last ? [toCitation(last)] : []
  return { observation: `Drafted a reply (the user will review and send):\n\n${text}`, citations }
}

const threadIdSchema = { type: 'string', description: 'The thread id, e.g. from a search result.' }

export const SEARCH_MAIL_TOOL: Tool = {
  name: 'search_mail',
  kind: 'read',
  description:
    "Search the user's real mailbox (hybrid keyword + semantic). Use this before stating anything about their mail.",
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Natural-language or keyword query.' },
      limit: { type: 'number', description: `Max results (default ${SEARCH_LIMIT_DEFAULT}, max ${SEARCH_LIMIT_MAX}).` }
    },
    required: ['query']
  },
  zod: z.object({ query: z.string().min(1), limit: z.number().int().positive().optional() }),
  run: (ctx, input) => searchMail(ctx, input.query as string, input.limit as number | undefined)
}

export const READ_THREAD_TOOL: Tool = {
  name: 'read_thread',
  kind: 'read',
  description: 'Read the recent messages of a thread (sender, date, body) to ground your answer.',
  inputSchema: { type: 'object', properties: { threadId: threadIdSchema }, required: ['threadId'] },
  zod: z.object({ threadId: z.string().min(1) }),
  run: async (ctx, input) => readThread(ctx, asThreadId(input.threadId as string))
}

export const LIST_PENDING_TOOL: Tool = {
  name: 'list_pending',
  kind: 'read',
  description: "List what currently needs the user's attention (the AI inbox brief: hero, pending, awaiting).",
  inputSchema: { type: 'object', properties: {} },
  zod: z.object({}).passthrough(),
  run: (ctx) => listPending(ctx)
}

export const DRAFT_REPLY_TOOL: Tool = {
  name: 'draft_reply',
  kind: 'read',
  description: 'Prepare a draft reply to a thread for the user to review and send. Does NOT send.',
  inputSchema: {
    type: 'object',
    properties: {
      threadId: threadIdSchema,
      instruction: { type: 'string', description: 'Optional steering for the draft.' }
    },
    required: ['threadId']
  },
  zod: z.object({ threadId: z.string().min(1), instruction: z.string().optional() }),
  run: (ctx, input) =>
    draftReply(ctx, asThreadId(input.threadId as string), input.instruction as string | undefined)
}

/** All read tools, in advertised order. */
export const READ_TOOLS: Tool[] = [SEARCH_MAIL_TOOL, READ_THREAD_TOOL, LIST_PENDING_TOOL, DRAFT_REPLY_TOOL]
