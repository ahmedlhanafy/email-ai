import { randomUUID } from 'crypto'
import type { AccountId, ThreadId } from '@shared/domain/ids'
import type { AgentEvent, AgentToolName, ProposedAction } from '@shared/domain/agent'
import type { AgentId } from '@shared/domain/agent-def'
import type { Repositories } from '../storage/repositories'
import type { SearchService } from '../search/search-service'
import type { SmartReplyService } from '../replies/smart-reply-service'
import type { BriefService } from '../brief/brief-service'
import type { Logger } from '../core/logger'
import { NoChatBackendError, NoToolSupportError, isAbortError, type AIService } from '../ai/types'
import type { ToolChatMessage } from '../ai/types'
import type { ToolRegistry } from './tools/registry'
import type { AgentRegistry } from './agent-registry'
import { AgentRuntime, proposalDetail, proposalLabel, type RunContext } from './agent-runtime'

/** The renderer's verdict on a proposed mutating action, delivered via resolveApproval. */
interface ApprovalOutcome {
  approved: boolean
  resultSummary?: string
}

/** A pending mutating-action approval the run is suspended on, keyed `${runId}:${actionId}`. */
interface PendingApproval {
  resolve: (o: ApprovalOutcome) => void
}

/** Cap on how many user-led turns of history we persist/re-seed, to bound the multi-turn context. */
const MAX_HISTORY_USER_TURNS = 8

/**
 * Bound a session's re-seedable history to the last MAX_HISTORY_USER_TURNS user-led turns. Slicing at a
 * 'user' message boundary keeps the result valid to re-seed: every assistant tool_call still has its
 * paired tool result in the kept window, and the spliced history always starts with a 'user' message.
 */
function trimHistory(messages: ToolChatMessage[]): ToolChatMessage[] {
  const userIdxs = messages.map((m, i) => (m.role === 'user' ? i : -1)).filter((i) => i >= 0)
  if (userIdxs.length <= MAX_HISTORY_USER_TURNS) return messages
  return messages.slice(userIdxs[userIdxs.length - MAX_HISTORY_USER_TURNS])
}

/** The deps the facade injects into every run context (mirrors the old constructor args). */
interface AgentDeps {
  repos: Repositories
  ai: AIService
  search: SearchService
  smartReply: SmartReplyService
  brief: BriefService
}

/**
 * The Companion email agent (main-process slice) — now a THIN facade over the generic AgentRuntime +
 * registries. It owns the capability gate, the pending-approval map, and the propose-and-suspend bridge
 * to the renderer; the actual tool loop lives in AgentRuntime, dispatched by tool kind via ToolRegistry.
 *
 * READ tools (search/read/list_pending/draft_reply) auto-execute in-process and feed real mail back to
 * the model; MUTATING/OUTWARD tools (archive/snooze/label/move/trash/send) are NEVER executed here — the
 * runtime emits a 'proposal' and SUSPENDS until the renderer executes the action via its own triage/
 * compose stores and reports the outcome through 'agent:approve'. That keeps a single source of triage
 * truth and lets the same grounded model both find work and propose it.
 */
export class AgentService {
  /** Pending mutating-action approvals, keyed `${runId}:${actionId}`. */
  private pending = new Map<string, PendingApproval>()
  /** Pending clarifying questions the run is suspended on, keyed `${runId}:${askId}`. */
  private pendingAsks = new Map<string, { resolve: (text: string) => void }>()

  constructor(
    private toolRegistry: ToolRegistry,
    private agentRegistry: AgentRegistry,
    private deps: AgentDeps,
    private log: Logger
  ) {}

  /**
   * Drive one agent run to completion (or to the step limit / an error / a cancel). Streams narration,
   * tool calls, observations, proposals, action results, and a terminal final/error/unavailable event
   * via `emit`. `runId` keys the pending approvals so the IPC handler can resolve them.
   */
  async run(
    runId: string,
    opts: { goal: string; accountIds?: AccountId[]; threadId?: ThreadId | null; sessionId?: string },
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<void> {
    try {
      // Gate on the AGENT role's route: it must be reachable AND tool-capable. Ollama has no native
      // tool use, so an Ollama-routed agent role surfaces as unavailable here even when reachable.
      await this.deps.ai.refreshChatAvailability()
      const agentCap = this.deps.ai.capabilities().roles.agent
      if (!agentCap || !agentCap.supportsTools || !agentCap.available) {
        emit({ type: 'unavailable' })
        return
      }

      const general = this.agentRegistry.get('general')
      if (!general) throw new Error("Agent definition 'general' is not registered.")

      const ctx: RunContext = {
        repos: this.deps.repos,
        search: this.deps.search,
        smartReply: this.deps.smartReply,
        brief: this.deps.brief,
        ai: this.deps.ai,
        registry: this.toolRegistry,
        ...(opts.accountIds ? { accountIds: opts.accountIds } : {}),
        ...(opts.threadId !== undefined ? { threadId: opts.threadId } : {}),
        log: this.log,
        emit,
        signal,
        depth: 0,
        proposeAndAwait: (agentId, toolName, input) =>
          this.proposeAndAwait(runId, agentId, toolName as AgentToolName, input, emit, signal),
        askAndAwait: (agentId, question, suggestions) =>
          this.askAndAwait(runId, agentId, question, suggestions, emit, signal)
      }

      // Multi-turn: a session's persisted history (model-facing messages, system msg excluded) re-seeds
      // the run so a follow-up continues the SAME conversation instead of a cold start. Empty for the
      // first turn (or a sessionless run), which makes runtime.run behave exactly as before.
      const prior = (opts.sessionId ? this.deps.repos.sessions.getHistory(opts.sessionId) : []) as ToolChatMessage[]

      // On a FOLLOW-UP turn, surface the new user message so it shows + persists. (The first turn is
      // already shown via the session's goal bubble; emitting here would duplicate it.)
      if (prior.length > 0) emit({ type: 'user', text: opts.goal })

      const runtime = new AgentRuntime(general, ctx)
      const result = await runtime.run(opts.goal, prior)
      // The runtime already emitted the terminal 'final' (or step-limit final); nothing more to do.

      // Persist the updated, re-seedable history so the next turn in this session continues from here.
      // Bounded to the last N user-led turns so context never grows unbounded.
      if (opts.sessionId)
        this.deps.repos.tx(() =>
          this.deps.repos.sessions.setHistory(opts.sessionId!, trimHistory(result.messages))
        )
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
   * Resolve a pending clarifying question the run is suspended on, with the user's reply (delivered via
   * the 'agent:answer' handler). The run resumes with `text` as the ask_user tool_result. No-op for
   * unknown/stale keys (idempotent).
   */
  resolveAnswer(runId: string, askId: string, text: string): void {
    const key = `${runId}:${askId}`
    const p = this.pendingAsks.get(key)
    if (!p) return
    this.pendingAsks.delete(key)
    p.resolve(text)
  }

  /**
   * Cancel a run's outstanding approvals (called from the 'agent:cancel' handler alongside the
   * AbortController). Resolves each as declined so the suspended run unwinds instead of hanging.
   */
  cancelRun(runId: string): void {
    this.failPending(runId)
  }

  /** Resolve every pending approval AND clarifying question for a run (declined / empty). */
  private failPending(runId: string): void {
    const prefix = `${runId}:`
    for (const [key, p] of this.pending) {
      if (key.startsWith(prefix)) {
        this.pending.delete(key)
        p.resolve({ approved: false })
      }
    }
    for (const [key, p] of this.pendingAsks) {
      if (key.startsWith(prefix)) {
        this.pendingAsks.delete(key)
        p.resolve('')
      }
    }
  }

  /**
   * Emit a clarifying question and SUSPEND until the renderer reports the user's reply (via
   * 'agent:answer'). Mirrors proposeAndAwait: registers a pending entry keyed `${runId}:${askId}`,
   * awaits it, and returns the reply as the ask_user tool_result the model resumes from. An empty reply
   * (cancel / declined) is returned as a short note so the model can wind down gracefully.
   */
  private async askAndAwait(
    runId: string,
    agentId: AgentId,
    question: string,
    suggestions: string[] | undefined,
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<string> {
    const askId = randomUUID()
    // Stamp with the asking agent's id so a delegated child's question nests inside its delegation
    // section (and answerAgentAsk can flip it) instead of rendering loose at the top level.
    emit({ type: 'ask', askId, question, agentId, ...(suggestions ? { suggestions } : {}) })

    const text = await new Promise<string>((resolve) => {
      const key = `${runId}:${askId}`
      this.pendingAsks.set(key, { resolve })
      if (signal.aborted) {
        this.pendingAsks.delete(key)
        resolve('')
      }
    })

    return text.trim() || 'The user did not answer; stop and wait for further instruction.'
  }

  /**
   * Propose a mutating/outward action and SUSPEND until the renderer reports the outcome. Emits the
   * 'proposal', registers a pending approval keyed `${runId}:${actionId}`, awaits it, then emits the
   * resulting 'action_result' and returns the tool_result content the model continues from.
   */
  private async proposeAndAwait(
    runId: string,
    agentId: AgentId,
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
    // Stamp proposal + its result with the proposing agent's id so a delegated child's proposal nests
    // inside its delegation section instead of rendering loose at the top level.
    emit({ type: 'proposal', action, agentId })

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
      emit({ type: 'action_result', actionId: action.actionId, ok: true, skipped: false, summary, agentId })
      return summary
    }
    emit({
      type: 'action_result',
      actionId: action.actionId,
      ok: false,
      skipped: true,
      summary: 'Skipped (not approved).',
      agentId
    })
    return 'User declined this action.'
  }
}
