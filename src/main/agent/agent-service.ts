import { randomUUID } from 'crypto'
import type { AccountId, ThreadId } from '@shared/domain/ids'
import type { AgentEvent, AgentToolName, ProposedAction } from '@shared/domain/agent'
import type { Repositories } from '../storage/repositories'
import type { SearchService } from '../search/search-service'
import type { SmartReplyService } from '../replies/smart-reply-service'
import type { BriefService } from '../brief/brief-service'
import type { Logger } from '../core/logger'
import { NoChatBackendError, NoToolSupportError, isAbortError, type AIService } from '../ai/types'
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
    opts: { goal: string; accountIds?: AccountId[]; threadId?: ThreadId | null },
    emit: (e: AgentEvent) => void,
    signal: AbortSignal
  ): Promise<void> {
    try {
      // Gate on the AGENT feature's route (not the legacy global supportsTools, which reflects the
      // unrelated global chatProvider — typically 'ollama' → always false). The agent needs a reachable,
      // tool-capable cloud backend for its configured route.
      await this.deps.ai.refreshChatAvailability()
      const agentCap = this.deps.ai.capabilities().features.agent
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
        proposeAndAwait: (_agentId, toolName, input) =>
          this.proposeAndAwait(runId, toolName as AgentToolName, input, emit, signal)
      }

      const runtime = new AgentRuntime(general, ctx)
      await runtime.run(opts.goal)
      // The runtime already emitted the terminal 'final' (or step-limit final); nothing more to do.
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
