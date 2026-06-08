// src/shared/domain/agent.ts — create VERBATIM:
import type { MessageId, ThreadId } from './ids'
import type { AgentId } from './agent-def'
import type { UiBlock } from './ui-dsl'

/** Tools the agent can invoke. Read tools run in-process; the rest are proposed for user approval. */
export type AgentToolName =
  | 'search_mail' | 'read_thread' | 'list_pending' | 'draft_reply'
  | 'archive_thread' | 'snooze_thread' | 'label_thread' | 'move_thread' | 'trash_thread' | 'send_reply'
  | 'present' | 'delegate' | 'ask_user' | 'find_newsletters'

/** A real, retrieved message the agent surfaced as evidence. */
export interface AgentCitation {
  messageId: MessageId
  threadId: ThreadId
  subject: string
  from: string
  date: number
  snippet?: string
}

/** A mutating/outward action the agent proposes; executed renderer-side ONLY on user approval. */
export interface ProposedAction {
  actionId: string
  tool: AgentToolName
  /** validated input, e.g. { threadId } | { threadId, untilMs } | { threadId, body } | { threadId, label } */
  input: Record<string, unknown>
  /** one-line human label, e.g. "Archive 'Weekly digest'" */
  label: string
  /** longer human rationale */
  detail: string
}

/** Streamed agent events, carried over the 'agent:event' channel as { runId, event }. */
export type AgentEvent =
  | { type: 'user'; text: string; agentId?: AgentId }
  | { type: 'narration'; delta: string; agentId?: AgentId }
  | { type: 'tool_call'; callId: string; tool: AgentToolName; label: string; agentId?: AgentId }
  | { type: 'observation'; callId: string; summary: string; citations: AgentCitation[]; agentId?: AgentId }
  | { type: 'proposal'; action: ProposedAction; agentId?: AgentId }
  | { type: 'action_result'; actionId: string; ok: boolean; skipped: boolean; summary: string; agentId?: AgentId }
  | { type: 'draft'; threadId: ThreadId; subject: string; body: string; agentId?: AgentId }
  | { type: 'ask'; askId: string; question: string; suggestions?: string[]; agentId?: AgentId }
  | { type: 'final'; summary: string; citations: AgentCitation[]; agentId?: AgentId }
  | { type: 'error'; message: string; agentId?: AgentId }
  | { type: 'unavailable'; agentId?: AgentId }
  | { type: 'ui'; block: UiBlock; agentId?: AgentId }
  | { type: 'delegation_start'; agentId: AgentId; parentAgentId?: AgentId; label: string }
  | { type: 'delegation_end'; agentId: AgentId }
