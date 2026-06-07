// src/main/agent/tools/registry.ts — the tool registry: name -> Tool, with name-list resolution and
// ChatTool schema projection for a given agent definition's toolNames.
import type { ChatTool } from '../../ai/types'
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

  /** Resolve a list of tool names to Tool objects; throws on an unknown name (dev guard). */
  resolve(names: string[]): Tool[] {
    return names.map((n) => {
      const t = this.tools.get(n)
      if (!t) throw new Error(`Unknown tool '${n}' referenced by an agent definition.`)
      return t
    })
  }

  /** Project a name list to the ChatTool[] schemas advertised to the model. */
  schemasFor(names: string[]): ChatTool[] {
    return this.resolve(names).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema
    }))
  }
}
