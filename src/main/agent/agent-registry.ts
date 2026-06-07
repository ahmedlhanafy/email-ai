// src/main/agent/agent-registry.ts — the agent registry: AgentId -> AgentDefinition (register/get/list).
import type { AgentId, AgentDefinition } from '@shared/domain/agent-def'

/** A registry of declarative agent definitions the runtime can spawn by id. */
export class AgentRegistry {
  private defs = new Map<AgentId, AgentDefinition>()

  /** Register an agent definition (last registration of an id wins; called once at boot). */
  register(d: AgentDefinition): void {
    this.defs.set(d.id, d)
  }

  /** Look up an agent definition by id. */
  get(id: AgentId): AgentDefinition | undefined {
    return this.defs.get(id)
  }

  /** All registered definitions. */
  list(): AgentDefinition[] {
    return [...this.defs.values()]
  }
}
