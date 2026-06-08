// src/main/agent/tools/types.ts — the Tool contract + the per-run execution context shared by all
// tools and the generic runtime. Read tools auto-execute in-process (via run); mutate/present/delegate
// tools are dispatched by kind inside the runtime.
import type { z } from 'zod'
import type { AccountId } from '@shared/domain/ids'
import type { AgentId } from '@shared/domain/agent-def'
import type { AgentCitation, AgentEvent } from '@shared/domain/agent'
import type { UiBlock } from '@shared/domain/ui-dsl'
import type { Repositories } from '../../storage/repositories'
import type { SearchService } from '../../search/search-service'
import type { SmartReplyService } from '../../replies/smart-reply-service'
import type { BriefService } from '../../brief/brief-service'
import type { AIService } from '../../ai/types'

/** How the runtime dispatches a tool: in-process read, propose-and-suspend mutate, DSL present, sub-agent delegate, or ask-the-user-and-suspend. */
export type ToolKind = 'read' | 'mutate' | 'present' | 'delegate' | 'ask'

/** What a read tool returns: an observation fed back to the model, citations, and optional DSL blocks. */
export interface ReadToolOutcome {
  observation: string
  citations: AgentCitation[]
  blocks?: UiBlock[]
}

/** The per-run dependencies + emit/signal a read tool's `run` is invoked with. */
export interface ToolRunContext {
  repos: Repositories
  search: SearchService
  smartReply: SmartReplyService
  brief: BriefService
  ai: AIService
  accountIds?: AccountId[]
  agentId: AgentId
  emit: (e: AgentEvent) => void
  signal: AbortSignal
}

/**
 * A registered tool. `inputSchema` is the JSON-schema advertised to the model (verbatim from the old
 * buildToolSchemas); `zod` validates the model's input before dispatch; `run` is present ONLY for read
 * tools (mutate/present/delegate are handled by the runtime by kind).
 */
export interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  zod: z.ZodTypeAny
  kind: ToolKind
  run?: (ctx: ToolRunContext, input: Record<string, unknown>) => Promise<ReadToolOutcome>
}
