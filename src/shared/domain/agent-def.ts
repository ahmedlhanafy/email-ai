// src/shared/domain/agent-def.ts — pure-data agent definitions (no functions, no main imports).

/** Stable identifier for a registered agent. */
export type AgentId = 'general' | 'example' | 'unsubscriber'

/** A declarative description of an agent: its prompt, allowed tools, and delegation reach. */
export interface AgentDefinition {
  id: AgentId
  name: string
  description: string
  systemPrompt: string
  toolNames: string[]
  maxSteps?: number
  canDelegateTo?: AgentId[]
}
