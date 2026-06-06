import { randomUUID } from 'crypto'
import { z } from 'zod'
import type { AccountId, ThreadId } from '@shared/domain/ids'
import { asThreadId } from '@shared/domain/ids'
import type { AgentCitation, AgentEvent, AgentToolName, ProposedAction } from '@shared/domain/agent'
import type { Message } from '@shared/domain/model'
import type { BriefItem } from '@shared/domain/brief'
import type { Repositories } from '../storage/repositories'
import type { SearchService } from '../search/search-service'
import type { SmartReplyService } from '../replies/smart-reply-service'
import type { BriefService } from '../brief/brief-service'
import type { Logger } from '../core/logger'
import {
  NoChatBackendError,
  NoToolSupportError,
  isAbortError,
  type AIService,
  type ChatTool,
  type ToolCall,
  type ToolChatMessage,
  type ToolResultMsg
} from '../ai/types'

/** Max tool-loop turns before we force a final summary (bounds runaway agent loops). */
const MAX_STEPS = 8
/** Per-message body cap when assembling read_thread context (chars). */
const READ_MSG_CHARS = 1500
/** How many of the most-recent messages read_thread includes. */
const READ_RECENT = 6
/** Default + ceiling for search_mail result counts. */
const SEARCH_LIMIT_DEFAULT = 6
const SEARCH_LIMIT_MAX = 12

const SYSTEM_PROMPT =
  "You are Lumen's email agent. You work ONLY from tool results — search and read real mail before " +
  'stating anything. NEVER claim you performed an action (archived, snoozed, sent, etc.) unless a tool ' +
  "result confirms it — mutating actions require the user's approval and you will be told the outcome. " +
  'Use draft_reply to prepare replies; the user reviews and sends.\n\n' +
  'WRITING STYLE — this applies to EVERYTHING the user reads (your narration and your final summary): ' +
  'write in plain, calm prose for a person. Refer to emails by SENDER and SUBJECT, never by an id or ' +
  'code. NEVER print thread ids, message ids, or bracketed codes like [01H...] — those exist only for ' +
  'your tool calls. Do not use markdown, backticks, or asterisks. Keep it short — a few sentences. ' +
  'When finished, give a brief factual summary of what you found and what was done or proposed.'

/** A read tool that auto-executes in-process, returning an observation + any evidence it surfaced. */
interface ReadToolOutcome {
  observation: string
  citations: AgentCitation[]
}

/** The renderer's verdict on a proposed mutating action, delivered via resolveApproval. */
interface ApprovalOutcome {
  approved: boolean
  resultSummary?: string
}

/** A pending mutating-action approval the run is suspended on, keyed `${runId}:${actionId}`. */
interface PendingApproval {
  resolve: (o: ApprovalOutcome) => void
}

/** Names of the read tools that auto-execute in-process (everything else is propose-and-confirm). */
const READ_TOOLS = new Set<AgentToolName>(['search_mail', 'read_thread', 'list_pending', 'draft_reply'])

/** Per-tool zod input schemas: bad model input yields an error observation instead of a thrown run. */
const inputSchemas: Record<AgentToolName, z.ZodTypeAny> = {
  search_mail: z.object({ query: z.string().min(1), limit: z.number().int().positive().optional() }),
  read_thread: z.object({ threadId: z.string().min(1) }),
  list_pending: z.object({}).passthrough(),
  draft_reply: z.object({ threadId: z.string().min(1), instruction: z.string().optional() }),
  archive_thread: z.object({ threadId: z.string().min(1) }),
  snooze_thread: z.object({ threadId: z.string().min(1), untilMs: z.number().int().positive() }),
  label_thread: z.object({ threadId: z.string().min(1), label: z.string().min(1) }),
  move_thread: z.object({ threadId: z.string().min(1), folder: z.string().min(1) }),
  trash_thread: z.object({ threadId: z.string().min(1) }),
  send_reply: z.object({ threadId: z.string().min(1), body: z.string().min(1) })
}

/**
 * The Companion email agent (main-process slice). Runs a native tool-use loop over the cloud chat
 * backend: READ tools (search/read/list_pending/draft_reply) auto-execute in-process and feed real
 * mail back to the model; MUTATING/OUTWARD tools (archive/snooze/label/move/trash/send) are NEVER
 * executed here — the agent emits a 'proposal' and SUSPENDS until the renderer executes the action
 * via its own triage/compose stores and reports the outcome through 'agent:approve'. That keeps a
 * single source of triage truth and lets the same grounded model both find work and propose it.
 */
export class AgentService {
  /** Pending mutating-action approvals, keyed `${runId}:${actionId}`. */
  private pending = new Map<string, PendingApproval>()

  /** The tool schemas advertised to the model (built once). */
  private readonly toolSchemas: ChatTool[]

  constructor(
    private repos: Repositories,
    private ai: AIService,
    private search: SearchService,
    private smartReply: SmartReplyService,
    private brief: BriefService,
    private log: Logger
  ) {
    this.toolSchemas = buildToolSchemas()
  }

  /**
   * Drive one agent run to completion (or to the step limit / an error / a cancel). Streams narration,
   * tool calls, observations, proposals, action results, and a terminal final/error/unavailable event
   * via `emit`. `runId` keys the pending approvals so the IPC handler can resolve them.
   */
  async run(
    runId: string,
    opts: { goal: string; accountIds?: AccountId[]; threadId?: ThreadId | null },
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<void> {
    try {
      // Gate on the AGENT feature's route (not the legacy global supportsTools, which reflects the
      // unrelated global chatProvider — typically 'ollama' → always false). The agent needs a reachable,
      // tool-capable cloud backend for its configured route.
      await this.ai.refreshChatAvailability()
      const agentCap = this.ai.capabilities().features.agent
      if (!agentCap || !agentCap.supportsTools || !agentCap.available) {
        emit({ type: 'unavailable' })
        return
      }

      const accountIds = opts.accountIds
      const messages: ToolChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: opts.threadId
            ? `${opts.goal}\n\n(The user is currently looking at thread ${opts.threadId}.)`
            : opts.goal
        }
      ]

      const allCitations: AgentCitation[] = []
      let lastAssistantText = ''

      for (let step = 0; step < MAX_STEPS; step++) {
        if (signal.aborted) return

        let assistantText = ''
        const toolCalls: ToolCall[] = []
        for await (const chunk of this.ai.chatWithToolsStream(messages, this.toolSchemas, {
          signal,
          maxTokens: 1024,
          feature: 'agent'
        })) {
          if (chunk.type === 'text') {
            assistantText += chunk.delta
            emit({ type: 'narration', delta: chunk.delta })
          } else if (chunk.type === 'tool_call') {
            toolCalls.push(chunk.call)
            emit({
              type: 'tool_call',
              callId: chunk.call.id,
              tool: chunk.call.name as AgentToolName,
              label: humanLabel(chunk.call)
            })
          }
          // 'done' carries the stop reason; the presence of toolCalls drives the loop below.
        }

        lastAssistantText = assistantText || lastAssistantText
        messages.push({ role: 'assistant', content: assistantText, toolCalls })

        // No tool calls => the assistant has finished its turn: emit the final summary and stop.
        if (toolCalls.length === 0) {
          emit({ type: 'final', summary: assistantText, citations: dedupeCitations(allCitations) })
          return
        }

        const results: ToolResultMsg[] = []
        for (const call of toolCalls) {
          if (signal.aborted) return
          const tool = call.name as AgentToolName
          const schema = inputSchemas[tool]
          if (!schema) {
            results.push({ toolCallId: call.id, content: `Unknown tool '${call.name}'.`, isError: true })
            continue
          }
          const parsed = schema.safeParse(call.input)
          if (!parsed.success) {
            results.push({
              toolCallId: call.id,
              content: `Invalid input for ${tool}: ${parsed.error.message}`,
              isError: true
            })
            continue
          }
          const input = parsed.data as Record<string, unknown>

          if (READ_TOOLS.has(tool)) {
            const outcome = await this.runReadTool(tool, input, accountIds, emit, signal)
            allCitations.push(...outcome.citations)
            emit({ type: 'observation', callId: call.id, summary: outcome.observation, citations: outcome.citations })
            results.push({ toolCallId: call.id, content: outcome.observation })
          } else {
            const content = await this.proposeAndAwait(runId, tool, input, emit, signal)
            results.push({ toolCallId: call.id, content })
          }
        }

        messages.push({ role: 'tool', results })
      }

      // Fell out of the loop without a no-tool-call turn: summarize with whatever we have.
      emit({
        type: 'final',
        summary: lastAssistantText || 'Reached the step limit.',
        citations: dedupeCitations(allCitations)
      })
    } catch (e) {
      if (e instanceof NoToolSupportError || e instanceof NoChatBackendError) {
        emit({ type: 'unavailable' })
        return
      }
      // Caller cancelled the run: settle quietly (the handler/renderer drive teardown).
      if (signal.aborted || isAbortError(e)) return
      this.log.error('agent run failed', e)
      emit({ type: 'error', message: e instanceof Error ? e.message : 'Agent run failed.' })
    } finally {
      // Never strand a suspended approval for this run.
      this.failPending(runId)
    }
  }

  /**
   * Resolve a pending mutating-action approval the run is suspended on. Called by the 'agent:approve'
   * handler with the renderer's verdict (and the result summary it reports after executing the action,
   * via its own triage/compose store). No-op for unknown/stale keys (idempotent).
   */
  resolveApproval(runId: string, actionId: string, approved: boolean, resultSummary?: string): void {
    const key = `${runId}:${actionId}`
    const p = this.pending.get(key)
    if (!p) return
    this.pending.delete(key)
    p.resolve({ approved, ...(resultSummary !== undefined ? { resultSummary } : {}) })
  }

  /**
   * Cancel a run's outstanding approvals (called from the 'agent:cancel' handler alongside the
   * AbortController). Resolves each as declined so the suspended run unwinds instead of hanging.
   */
  cancelRun(runId: string): void {
    this.failPending(runId)
  }

  /** Resolve every pending approval for a run as declined. */
  private failPending(runId: string): void {
    const prefix = `${runId}:`
    for (const [key, p] of this.pending) {
      if (key.startsWith(prefix)) {
        this.pending.delete(key)
        p.resolve({ approved: false })
      }
    }
  }

  /** Run one READ tool in-process and return its observation + any citations it surfaced. */
  private async runReadTool(
    tool: AgentToolName,
    input: Record<string, unknown>,
    accountIds: AccountId[] | undefined,
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<ReadToolOutcome> {
    switch (tool) {
      case 'search_mail':
        return this.searchMail(input.query as string, input.limit as number | undefined, accountIds)
      case 'read_thread':
        return this.readThread(asThreadId(input.threadId as string))
      case 'list_pending':
        return this.listPending(accountIds)
      case 'draft_reply':
        return this.draftReply(
          asThreadId(input.threadId as string),
          input.instruction as string | undefined,
          emit,
          signal
        )
      default:
        return { observation: `Tool '${tool}' is not a read tool.`, citations: [] }
    }
  }

  /** search_mail: hybrid retrieval -> a compact numbered list + citations for each hit. */
  private async searchMail(
    query: string,
    limit: number | undefined,
    accountIds: AccountId[] | undefined
  ): Promise<ReadToolOutcome> {
    const cap = Math.min(limit ?? SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX)
    const items = await this.search.hybrid(query, { limit: cap, ...(accountIds ? { accountIds } : {}) })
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
  private readThread(threadId: ThreadId): ReadToolOutcome {
    const all = this.repos.messages.listByThread(threadId)
    if (all.length === 0) return { observation: `No thread ${threadId}.`, citations: [] }
    const recent = all.slice(-READ_RECENT)
    const citations = recent.map(toCitation)
    const blocks = recent.map((m) => {
      const from = m.from.name || m.from.email
      const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, READ_MSG_CHARS)
      return `From: ${from} (${isoDate(m.date)})\n${body}`
    })
    const subject = recent[recent.length - 1].subject || '(no subject)'
    return { observation: `Thread "${subject}" (${recent.length} of ${all.length} messages):\n\n${blocks.join('\n\n---\n\n')}`, citations }
  }

  /** list_pending: summarize the AI brief's hero/pending/awaiting; suppressed when no AI brief. */
  private async listPending(accountIds: AccountId[] | undefined): Promise<ReadToolOutcome> {
    const result = await this.brief.getBrief({ ...(accountIds ? { accountIds } : {}) })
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
  private async draftReply(
    threadId: ThreadId,
    instruction: string | undefined,
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<ReadToolOutcome> {
    const { text } = await this.smartReply.draftReplyStream(threadId, () => {}, instruction, signal)
    const last = this.repos.messages.listByThread(threadId).at(-1)
    const subject = last?.subject || '(no subject)'
    if (!text.trim()) return { observation: 'Could not draft a reply for that thread.', citations: [] }
    emit({ type: 'draft', threadId, subject, body: text })
    return { observation: `Drafted a reply (the user will review and send):\n\n${text}`, citations: [] }
  }

  /**
   * Propose a mutating/outward action and SUSPEND until the renderer reports the outcome. Emits the
   * 'proposal', registers a pending approval keyed `${runId}:${actionId}`, awaits it, then emits the
   * resulting 'action_result' and returns the tool_result content the model continues from.
   */
  private async proposeAndAwait(
    runId: string,
    tool: AgentToolName,
    input: Record<string, unknown>,
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<string> {
    const action: ProposedAction = {
      actionId: randomUUID(),
      tool,
      input,
      label: proposalLabel(tool, input),
      detail: proposalDetail(tool, input)
    }
    emit({ type: 'proposal', action })

    const outcome = await new Promise<ApprovalOutcome>((resolve) => {
      const key = `${runId}:${action.actionId}`
      this.pending.set(key, { resolve })
      // If the run is already cancelled, settle as declined immediately.
      if (signal.aborted) {
        this.pending.delete(key)
        resolve({ approved: false })
      }
    })

    if (outcome.approved) {
      const summary = outcome.resultSummary || `${proposalLabel(tool, input)} — done.`
      emit({ type: 'action_result', actionId: action.actionId, ok: true, skipped: false, summary })
      return summary
    }
    emit({
      type: 'action_result',
      actionId: action.actionId,
      ok: false,
      skipped: true,
      summary: 'Skipped (not approved).'
    })
    return 'User declined this action.'
  }
}

/** Build the native tool schemas advertised to the model — minimal + well-described. */
function buildToolSchemas(): ChatTool[] {
  const threadId = { type: 'string', description: 'The thread id, e.g. from a search result.' }
  return [
    {
      name: 'search_mail',
      description: 'Search the user\'s real mailbox (hybrid keyword + semantic). Use this before stating anything about their mail.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Natural-language or keyword query.' },
          limit: { type: 'number', description: `Max results (default ${SEARCH_LIMIT_DEFAULT}, max ${SEARCH_LIMIT_MAX}).` }
        },
        required: ['query']
      }
    },
    {
      name: 'read_thread',
      description: 'Read the recent messages of a thread (sender, date, body) to ground your answer.',
      inputSchema: { type: 'object', properties: { threadId }, required: ['threadId'] }
    },
    {
      name: 'list_pending',
      description: 'List what currently needs the user\'s attention (the AI inbox brief: hero, pending, awaiting).',
      inputSchema: { type: 'object', properties: {} }
    },
    {
      name: 'draft_reply',
      description: 'Prepare a draft reply to a thread for the user to review and send. Does NOT send.',
      inputSchema: {
        type: 'object',
        properties: {
          threadId,
          instruction: { type: 'string', description: 'Optional steering for the draft.' }
        },
        required: ['threadId']
      }
    },
    {
      name: 'archive_thread',
      description: 'Propose archiving a thread (removed from inbox). Requires the user\'s approval.',
      inputSchema: { type: 'object', properties: { threadId }, required: ['threadId'] }
    },
    {
      name: 'snooze_thread',
      description: 'Propose snoozing a thread until a time. Requires the user\'s approval.',
      inputSchema: {
        type: 'object',
        properties: { threadId, untilMs: { type: 'number', description: 'Epoch ms to resurface the thread.' } },
        required: ['threadId', 'untilMs']
      }
    },
    {
      name: 'label_thread',
      description: 'Propose applying a label to a thread. Requires the user\'s approval.',
      inputSchema: {
        type: 'object',
        properties: { threadId, label: { type: 'string', description: 'The label name.' } },
        required: ['threadId', 'label']
      }
    },
    {
      name: 'move_thread',
      description: 'Propose moving a thread to a folder. Requires the user\'s approval.',
      inputSchema: {
        type: 'object',
        properties: { threadId, folder: { type: 'string', description: 'Destination folder name.' } },
        required: ['threadId', 'folder']
      }
    },
    {
      name: 'trash_thread',
      description: 'Propose moving a thread to trash. Requires the user\'s approval.',
      inputSchema: { type: 'object', properties: { threadId }, required: ['threadId'] }
    },
    {
      name: 'send_reply',
      description: 'Propose sending a reply to a thread. Requires the user\'s approval (the user reviews the body first).',
      inputSchema: {
        type: 'object',
        properties: { threadId, body: { type: 'string', description: 'The reply body to send.' } },
        required: ['threadId', 'body']
      }
    }
  ]
}

/** A short human label for a tool_call, shown in the run timeline. */
function humanLabel(call: ToolCall): string {
  const i = call.input as Record<string, unknown>
  switch (call.name as AgentToolName) {
    case 'search_mail':
      return `Searching mail for "${String(i.query ?? '')}"`
    case 'read_thread':
      return `Reading thread ${String(i.threadId ?? '')}`
    case 'list_pending':
      return 'Checking what needs attention'
    case 'draft_reply':
      return `Drafting a reply to ${String(i.threadId ?? '')}`
    default:
      return proposalLabel(call.name as AgentToolName, i)
  }
}

/** One-line human label for a proposed mutating action. */
function proposalLabel(tool: AgentToolName, input: Record<string, unknown>): string {
  const t = String(input.threadId ?? '')
  switch (tool) {
    case 'archive_thread':
      return `Archive thread ${t}`
    case 'snooze_thread':
      return `Snooze thread ${t} until ${isoDate(Number(input.untilMs))}`
    case 'label_thread':
      return `Label thread ${t} "${String(input.label ?? '')}"`
    case 'move_thread':
      return `Move thread ${t} to "${String(input.folder ?? '')}"`
    case 'trash_thread':
      return `Trash thread ${t}`
    case 'send_reply':
      return `Send a reply to thread ${t}`
    default:
      return `${tool} ${t}`
  }
}

/** Longer human rationale for a proposed mutating action. */
function proposalDetail(tool: AgentToolName, input: Record<string, unknown>): string {
  switch (tool) {
    case 'send_reply':
      return `Lumen proposes sending this reply:\n\n${String(input.body ?? '')}`
    default:
      return `Lumen proposes to ${proposalLabel(tool, input).toLowerCase()}. Approve to apply it.`
  }
}

/** Max length of a citation preview snippet (chars). */
const CITATION_SNIPPET_CAP = 200

/** Build an AgentCitation from a real retrieved message, including a short preview snippet. */
function toCitation(m: Message): AgentCitation {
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
function briefItemToCitation(it: BriefItem): AgentCitation {
  return {
    messageId: it.messageId,
    threadId: it.threadId,
    subject: it.title,
    from: it.fromName,
    date: it.waitingSince
  }
}

/** De-dupe citations by messageId, preserving first-seen order. */
function dedupeCitations(citations: AgentCitation[]): AgentCitation[] {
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
function isoDate(ms: number): string {
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : 'unknown'
}
