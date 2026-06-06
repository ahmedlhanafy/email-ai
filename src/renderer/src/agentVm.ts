// src/renderer/src/agentVm.ts — renderer view-model for an agentic Companion run.
import type { AgentCitation, AgentToolName } from '@shared/domain/agent'
import type { ThreadId } from '@shared/domain/ids'

/** A single rendered row in the agent's step timeline (a discriminated view of an AgentEvent). */
export type AgentStepVM =
  | {
      kind: 'narration'
      id: string
      text: string
    }
  | {
      kind: 'tool'
      id: string
      callId: string
      tool: AgentToolName
      label: string
      status: 'running' | 'done'
      summary?: string
      citations?: AgentCitation[]
    }
  | {
      kind: 'proposal'
      id: string
      actionId: string
      tool: AgentToolName
      label: string
      detail: string
      input: Record<string, unknown>
      status: 'awaiting' | 'approved' | 'skipped'
      resultSummary?: string
    }
  | {
      kind: 'draft'
      id: string
      threadId: ThreadId
      subject: string
      body: string
    }

/** The full state of one agentic Companion run, reduced from the streamed AgentEvents. */
export interface AgentRun {
  id: string
  goal: string
  status: 'running' | 'awaiting' | 'done' | 'error' | 'unavailable'
  /** The agent's running prose, accumulated across narration deltas. */
  narration: string
  steps: AgentStepVM[]
  drafts: { threadId: ThreadId; subject: string; body: string }[]
  summary: string | null
  citations: AgentCitation[]
}
