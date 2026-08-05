// src/main/agent/agent-runtime.ts — the generic agent tool-loop. Owns the structure of the former
// AgentService.run loop, but dispatches by tool.kind via the ToolRegistry instead of a hardcoded
// switch. One AgentRuntime drives one AgentDefinition; delegation (P4) spawns child runtimes.
import type { AccountId, ThreadId } from '@shared/domain/ids'
import type { AgentDefinition, AgentId } from '@shared/domain/agent-def'
import type { AgentCitation, AgentEvent, AgentToolName } from '@shared/domain/agent'
import type { Logger } from '../core/logger'
import type { Repositories } from '../storage/repositories'
import type { SearchService } from '../search/search-service'
import type { SmartReplyService } from '../replies/smart-reply-service'
import type { BriefService } from '../brief/brief-service'
import type {
  AIService,
  ChatTool,
  ToolCall,
  ToolChatMessage,
  ToolResultMsg
} from '../ai/types'
import type { z } from 'zod'
import type { ToolRegistry } from './tools/registry'
import type { ToolRunContext } from './tools/types'
import { runPresent } from './tools/present-tool'
import { presentInputSchema } from './tools/ui-validate'
import { dedupeCitations, isoDate } from './tools/util'
import { makeDelegateTool, resolveDelegate } from './tools/delegate-tool'

/** Default max tool-loop turns before we force a final summary (bounds runaway agent loops). */
const MAX_STEPS = 8

/**
 * The per-run dependencies + bound callbacks a runtime needs. `emit` already stamps the appropriate
 * agentId (root runtimes pass an emit that leaves agentId unset; delegated children pass one that
 * stamps the child id). `proposeAndAwait` is bound by the service to runId + the shared pending map.
 */
export interface RunContext {
  repos: Repositories
  search: SearchService
  smartReply: SmartReplyService
  brief: BriefService
  ai: AIService
  registry: ToolRegistry
  accountIds?: AccountId[]
  threadId?: ThreadId | null
  log: Logger
  emit: (e: AgentEvent) => void
  signal: AbortSignal
  depth: number
  /**
   * The agent id this context is driving, used as `parentAgentId` when this context delegates. The root
   * service leaves it unset (root events are unstamped / 'general'); runDelegate sets it on child ctxs.
   */
  agentId?: AgentId
  /** Propose a mutating action and SUSPEND until the renderer reports the outcome; returns tool_result content. */
  proposeAndAwait: (agentId: AgentDefinition['id'], toolName: string, input: Record<string, unknown>) => Promise<string>
  /** Ask the user a clarifying question and SUSPEND until they answer; returns their reply as tool_result content. */
  askAndAwait: (agentId: AgentDefinition['id'], question: string, suggestions: string[] | undefined) => Promise<string>
}

/** Drives one agent definition's tool loop to a terminal final/error/step-limit. */
export class AgentRuntime {
  /** The tool schemas advertised to the model for this definition (built once). */
  private readonly schemas: ChatTool[]

  constructor(
    private def: AgentDefinition,
    private ctx: RunContext
  ) {
    this.schemas = buildSchemas(def, ctx.registry)
  }

  /**
   * Run the loop for `goal`, streaming narration/tool_call/observation/proposal/action_result/draft/ui
   * events via ctx.emit, ending with a 'final' (the caller does NOT re-emit it). Returns the summary +
   * de-duped citations so a delegating parent can fold the child's result into its own tool_result, plus
   * the model-facing `messages` (system message dropped) so a follow-up turn can re-seed this run's
   * context as its `prior`.
   *
   * `prior` is the previous turn's re-seedable history (a multi-turn follow-up); it is spliced BETWEEN
   * the system message and the new user message so the model continues the conversation with full context.
   */
  async run(
    goal: string,
    prior: ToolChatMessage[] = []
  ): Promise<{ summary: string; citations: AgentCitation[]; messages: ToolChatMessage[] }> {
    const { ctx } = this
    const maxSteps = this.def.maxSteps ?? MAX_STEPS

    const messages: ToolChatMessage[] = [
      { role: 'system', content: this.def.systemPrompt },
      ...prior,
      {
        role: 'user',
        content: ctx.threadId
          ? `${goal}\n\n(The user is currently looking at thread ${ctx.threadId}.)`
          : goal
      }
    ]

    const allCitations: AgentCitation[] = []
    let lastAssistantText = ''

    for (let step = 0; step < maxSteps; step++) {
      if (ctx.signal.aborted)
        return { summary: lastAssistantText, citations: dedupeCitations(allCitations), messages: messages.slice(1) }

      let assistantText = ''
      const toolCalls: ToolCall[] = []
      for await (const chunk of ctx.ai.chatWithToolsStream(messages, this.schemas, {
        signal: ctx.signal,
        maxTokens: 1024,
        role: 'agent',
        feature: 'companion'
      })) {
        if (chunk.type === 'text') {
          assistantText += chunk.delta
          ctx.emit({ type: 'narration', delta: chunk.delta })
        } else if (chunk.type === 'tool_call') {
          toolCalls.push(chunk.call)
          ctx.emit({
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
        const citations = dedupeCitations(allCitations)
        // A delegated child (depth>0) must NOT emit a top-level 'final': that event ignores agentId in
        // the reducer and would terminate the WHOLE run. The child's summary already flows back to the
        // parent via this return value (-> runDelegate -> delegation_end + tool_result). Only the root run emits 'final'.
        if (ctx.depth === 0) ctx.emit({ type: 'final', summary: assistantText, citations })
        return { summary: assistantText, citations, messages: messages.slice(1) }
      }

      const results: ToolResultMsg[] = []
      for (const call of toolCalls) {
        if (ctx.signal.aborted)
          return { summary: lastAssistantText, citations: dedupeCitations(allCitations), messages: messages.slice(1) }

        const tool = ctx.registry.get(call.name)
        if (!tool || !this.def.toolNames.includes(call.name)) {
          results.push({ toolCallId: call.id, content: `Unknown tool '${call.name}'.`, isError: true })
          continue
        }
        const parsed = tool.zod.safeParse(call.input)
        if (!parsed.success) {
          results.push({
            toolCallId: call.id,
            content: `Invalid input for ${tool.name}: ${parsed.error.message}`,
            isError: true
          })
          continue
        }
        const input = parsed.data as Record<string, unknown>

        if (tool.kind === 'read') {
          if (!tool.run) {
            results.push({ toolCallId: call.id, content: `Tool '${tool.name}' has no run.`, isError: true })
            continue
          }
          const toolCtx: ToolRunContext = {
            repos: ctx.repos,
            search: ctx.search,
            smartReply: ctx.smartReply,
            brief: ctx.brief,
            ai: ctx.ai,
            ...(ctx.accountIds ? { accountIds: ctx.accountIds } : {}),
            agentId: this.def.id,
            emit: ctx.emit,
            signal: ctx.signal
          }
          const outcome = await tool.run(toolCtx, input)
          allCitations.push(...outcome.citations)
          ctx.emit({ type: 'observation', callId: call.id, summary: outcome.observation, citations: outcome.citations })
          if (outcome.blocks) {
            for (const block of outcome.blocks) ctx.emit({ type: 'ui', block })
          }
          results.push({ toolCallId: call.id, content: outcome.observation })
        } else if (tool.kind === 'mutate') {
          const content = await ctx.proposeAndAwait(this.def.id, tool.name, input)
          results.push({ toolCallId: call.id, content })
        } else if (tool.kind === 'ask') {
          // ask_user: emit an 'ask' and SUSPEND the live run until the renderer reports the user's reply
          // via agent:answer (mirrors propose+confirm). The reply returns as this tool_result, so the
          // model keeps the entire conversation in context across the question — no new run is started.
          const question = String(input.question ?? '')
          const suggestions = Array.isArray(input.suggestions)
            ? (input.suggestions as unknown[]).map((s) => String(s)).slice(0, 4)
            : undefined
          const answer = await ctx.askAndAwait(this.def.id, question, suggestions)
          ctx.emit({ type: 'observation', callId: call.id, summary: `User answered: ${answer}`, citations: [] })
          results.push({ toolCallId: call.id, content: answer })
        } else if (tool.kind === 'present') {
          // present: zod has already validated `input` against presentInputSchema (tool.zod); ground
          // every id against the repos (drops fabricated refs / emptied blocks) and emit each survivor.
          const content = runPresent(
            {
              repos: ctx.repos,
              ...(ctx.accountIds ? { accountIds: ctx.accountIds } : {}),
              emit: ctx.emit,
              agentId: this.def.id
            },
            parsed.data as z.infer<typeof presentInputSchema>
          )
          // Resolve the tool_call chip: the present branch emits no observation otherwise, so the chip
          // would stay 'running' ('working…') forever next to the rendered DSL.
          ctx.emit({ type: 'observation', callId: call.id, summary: content, citations: [] })
          results.push({ toolCallId: call.id, content })
        } else if (tool.kind === 'delegate') {
          // delegate: spawn a child runtime for the requested sub-agent, run it to completion, and fold
          // its summary back as this tool_result. Recursion guard + grounding of agentId live in runDelegate.
          const content = await this.runDelegate(input as { agentId: string; goal: string })
          // Resolve the parent's delegate tool_call chip (it sits above the nested section); without an
          // observation it would otherwise stay 'running' ('working…') for the rest of the run.
          ctx.emit({ type: 'observation', callId: call.id, summary: content, citations: [] })
          results.push({ toolCallId: call.id, content })
        } else {
          results.push({
            toolCallId: call.id,
            content: `Tool '${tool.name}' (${tool.kind}) is not yet supported.`,
            isError: true
          })
        }
      }

      messages.push({ role: 'tool', results })
    }

    // Fell out of the loop without a no-tool-call turn: summarize with whatever we have.
    const citations = dedupeCitations(allCitations)
    const summary = lastAssistantText || 'Reached the step limit.'
    // As above, a delegated child never emits 'final' (it would terminate the whole run); the summary
    // is returned to runDelegate instead. Only the root run emits the terminal 'final'.
    if (ctx.depth === 0) ctx.emit({ type: 'final', summary, citations })
    return { summary, citations, messages: messages.slice(1) }
  }

  /**
   * Spawn a sub-agent for `agentId` and run it to completion on `goal`, returning its final summary as
   * this parent's tool_result. The child shares this run's signal (one cancel unwinds all), the SAME
   * proposeAndAwait (same runId + shared pending map — nested proposals resolve through the existing
   * agent:approve path with zero changes) and the SAME root emit, wrapped so every child event is stamped
   * with the child agentId. Recursion is bounded at depth >= 2.
   */
  private async runDelegate(input: { agentId: string; goal: string }): Promise<string> {
    const { ctx } = this
    const { agentId, goal } = input

    // Recursion guard: depth 0 (root) -> may delegate; depth 1 child -> may delegate; depth >= 2 stops.
    if (ctx.depth >= 2) return 'Delegation depth exceeded.'

    const def = this.lookupAgent(agentId)
    if (!def) return `Cannot delegate: no sub-agent '${agentId}' is registered.`

    // Announce the hand-off, stamping the CHILD id; parentAgentId is whoever this context drives (root -> unset).
    ctx.emit(
      stampAgent(
        {
          type: 'delegation_start',
          agentId: def.id,
          ...(ctx.agentId ? { parentAgentId: ctx.agentId } : {}),
          label: def.name
        },
        def.id
      )
    )

    // Every event the child emits bubbles through the SAME parent emit, stamped with the child id first.
    // stampAgent only sets agentId when unset, so a grandchild's id (stamped deeper) survives this bubble.
    const childEmit = (e: AgentEvent): void => ctx.emit(stampAgent(e, def.id))

    const childCtx: RunContext = {
      ...ctx,
      depth: ctx.depth + 1,
      agentId: def.id,
      emit: childEmit
      // proposeAndAwait is inherited verbatim (same bound fn, same runId + shared pending map); the child
      // runtime invokes it with its OWN def.id, so nested proposals are tagged with the child agent.
    }

    const child = new AgentRuntime(def, childCtx)
    const res = await child.run(goal)

    ctx.emit(stampAgent({ type: 'delegation_end', agentId: def.id }, def.id))
    return res.summary
  }

  /** Resolve a delegable agent definition by id, constrained to THIS definition's canDelegateTo. */
  private lookupAgent(agentId: string): AgentDefinition | undefined {
    if (!this.def.canDelegateTo?.includes(agentId as AgentId)) return undefined
    return resolveDelegate(agentId as AgentId)
  }
}

/**
 * Stamp `agentId` onto an event ONLY if it is not already set, then return it. This is what makes child
 * events carry the child id as they bubble up through a parent's emit: the deepest emitter stamps first
 * (e.g. runPresent stamps its own id; the child runtime's childEmit re-stamps the same id — a no-op),
 * and an already-stamped grandchild id survives every bubble up to the root. Mutates in place (events are
 * fresh per emit) and is a no-op for the two delegation variants, whose `agentId` is required and meaningful.
 */
function stampAgent(event: AgentEvent, agentId: AgentId): AgentEvent {
  if (event.type === 'delegation_start' || event.type === 'delegation_end') return event
  if (event.agentId === undefined) event.agentId = agentId
  return event
}

/**
 * Build the ChatTool schemas advertised for a definition. Identical to registry.schemasFor EXCEPT the
 * delegate tool: its advertised `agentId` enum must be exactly THIS parent's canDelegateTo, so we rebuild
 * it per-definition (the registry's shared delegate tool carries an empty enum placeholder). The delegate
 * tool is omitted entirely when canDelegateTo is empty even if 'delegate' is in toolNames.
 */
function buildSchemas(def: AgentDefinition, registry: ToolRegistry): ChatTool[] {
  const out: ChatTool[] = []
  const canDelegateTo = def.canDelegateTo ?? []
  for (const name of def.toolNames) {
    if (name === 'delegate') {
      if (canDelegateTo.length === 0) continue
      const t = makeDelegateTool(canDelegateTo)
      out.push({ name: t.name, description: t.description, inputSchema: t.inputSchema })
      continue
    }
    const t = registry.get(name)
    if (!t) throw new Error(`Unknown tool '${name}' referenced by agent '${def.id}'.`)
    out.push({ name: t.name, description: t.description, inputSchema: t.inputSchema })
  }
  return out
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
    case 'present':
      return 'Presenting results'
    case 'find_newsletters':
      return `Scanning for newsletters (last ${String(i.sinceDays ?? '')} days)`
    case 'ask_user':
      return 'Asking a question'
    case 'delegate':
      return `Handing off to ${String(i.agentId ?? 'a specialist')}`
    default:
      return proposalLabel(call.name as AgentToolName, i)
  }
}

/** One-line human label for a proposed mutating action. */
export function proposalLabel(tool: AgentToolName, input: Record<string, unknown>): string {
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
export function proposalDetail(tool: AgentToolName, input: Record<string, unknown>): string {
  switch (tool) {
    case 'send_reply':
      return `Lumen proposes sending this reply:\n\n${String(input.body ?? '')}`
    default:
      return `Lumen proposes to ${proposalLabel(tool, input).toLowerCase()}. Approve to apply it.`
  }
}
