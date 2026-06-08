// src/main/agent/tools/registry.ts — the tool registry: name -> Tool, with single-name lookup.
import type { Tool } from './types'

/** A registry of all tools an agent definition may reference by name. */
export class ToolRegistry {
  private tools = new Map<string, Tool>()

  /** Register a tool (last registration of a name wins; dev-time, called once at boot). */
  register(t: Tool): void {
    this.tools.set(t.name, t)
  }

  /** Look up a single tool by name. */
  get(name: string): Tool | undefined {
    return this.tools.get(name)
  }
}
