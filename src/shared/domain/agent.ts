// src/shared/domain/agent.ts — create VERBATIM:
import type { MessageId, ThreadId } from './ids'

/** Tools the agent can invoke. Read tools run in-process; the rest are proposed for user approval. */
export type AgentToolName =
  | 'search_mail' | 'read_thread' | 'list_pending' | 'draft_reply'
  | 'archive_thread' | 'snooze_thread' | 'label_thread' | 'move_thread' | 'trash_thread' | 'send_reply'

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
  | { type: 'narration'; delta: string }
  | { type: 'tool_call'; callId: string; tool: AgentToolName; label: string }
  | { type: 'observation'; callId: string; summary: string; citations: AgentCitation[] }
  | { type: 'proposal'; action: ProposedAction }
  | { type: 'action_result'; actionId: string; ok: boolean; skipped: boolean; summary: string }
  | { type: 'draft'; threadId: ThreadId; subject: string; body: string }
  | { type: 'final'; summary: string; citations: AgentCitation[] }
  | { type: 'error'; message: string }
  | { type: 'unavailable' }
