// src/main/agent/tools/delegate-tool.ts — the `delegate` tool (kind:'delegate'). It lets an orchestrating
// agent hand a narrow sub-task to a specialist sub-agent and fold the child's concise summary back into
// its own reasoning. The tool itself does NOT spawn anything: the runtime's 'delegate' dispatch branch
// calls runDelegate (which builds the child context + child runtime). This module only carries the
// schema/description advertised to the model + the zod validator the runtime parses input with.
import { z } from 'zod'
import type { AgentId, AgentDefinition } from '@shared/domain/agent-def'
import type { Tool } from './types'

/**
 * The AgentRegistry the runtime resolves delegation targets from. delegate is the one tool whose dispatch
 * (runDelegate) needs to look up OTHER agent definitions, and the RunContext (built by the AgentService
 * facade, which this phase must not touch) carries only the ToolRegistry. So index.ts injects the agent
 * registry here at boot via setDelegationRegistry; the runtime reads it through resolveDelegate. It is a
 * process singleton set once during construction — no per-run state lives here.
 */
interface AgentLookup {
  get(id: AgentId): AgentDefinition | undefined
}
let delegationRegistry: AgentLookup | undefined

/** Inject the agent registry used to resolve delegation targets (called once at boot from index.ts). */
export function setDelegationRegistry(reg: AgentLookup): void {
  delegationRegistry = reg
}

/** Resolve a delegation target by id, or undefined if no registry is wired / the id is unknown. */
export function resolveDelegate(id: AgentId): AgentDefinition | undefined {
  return delegationRegistry?.get(id)
}

/** Validated input for a delegate call: which registered sub-agent, and the goal to hand it. */
export const delegateInputSchema = z.object({
  agentId: z.string().min(1),
  goal: z.string().min(1)
})

/**
 * Build the `delegate` Tool for a given set of delegable agent ids. The runtime constructs one of these
 * per-parent definition from `def.canDelegateTo`, so the advertised `agentId` enum is exactly the agents
 * THIS parent is allowed to hand off to. Only advertised when canDelegateTo is non-empty (the runtime
 * omits the tool otherwise).
 */
export function makeDelegateTool(canDelegateTo: string[]): Tool {
  return {
    name: 'delegate',
    kind: 'delegate',
    description:
      'Hand a narrow, well-scoped sub-task to a specialist sub-agent. The sub-agent works on its own ' +
      'and returns a concise summary you can use; it may also present an interactive list to the user. ' +
      'Use this only when a focused helper fits the task better than doing it yourself, and briefly ' +
      'tell the user when you delegate.',
    inputSchema: {
      type: 'object',
      properties: {
        agentId: {
          type: 'string',
          enum: canDelegateTo,
          description: 'Which specialist sub-agent to hand the sub-task to.'
        },
        goal: {
          type: 'string',
          description: 'A clear, self-contained description of the sub-task for the sub-agent to carry out.'
        }
      },
      required: ['agentId', 'goal']
    },
    zod: delegateInputSchema
  }
}

/**
 * A registry-registered placeholder so `def.toolNames` may list 'delegate' and schema resolution / get()
 * succeed. The runtime REBUILDS the real per-parent delegate schema (with the correct agentId enum) from
 * canDelegateTo before advertising it to the model — this default carries an empty enum and is never the
 * one shown when a parent can actually delegate.
 */
export const DELEGATE_TOOL: Tool = makeDelegateTool([])
