import type { AgentEvent } from './agent'

/**
 * A user-created manual grouping for Companion agent sessions (like a ChatGPT/Claude folder). Sessions
 * carry an optional groupId pointing here; a null groupId means "ungrouped". Ordered by sortOrder.
 */
export interface SessionGroup {
  id: string
  name: string
  sortOrder: number
  createdAt: number
}

/**
 * A persisted Companion agent session: its title, optional manual group, the goal the last run started
 * with, and the full streamed transcript (the AgentEvent stream appended as a run executes). Survives
 * restarts so the Companion tab can list and re-open prior conversations.
 */
export interface AgentSession {
  id: string
  title: string
  groupId: string | null
  goal: string
  createdAt: number
  updatedAt: number
  transcript: AgentEvent[]
}

/** List-view shape: the session without its heavy transcript (the sessions sidebar only needs metadata). */
export type SessionSummary = Omit<AgentSession, 'transcript'>
