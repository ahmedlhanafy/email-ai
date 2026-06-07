// src/main/agent/tools/present-tool.ts — the `present` tool (kind:'present'). It lets an agent render a
// rich, interactive DSL block (or a list of blocks) instead of plain prose. The model passes either a
// single UiBlock or { blocks: UiBlock[] }; the runtime zod-validates, GROUNDS every id against the repos
// (dropping fabricated references — see ui-validate), emits one {type:'ui'} event per surviving block,
// and returns a short tool_result so the model knows how many rendered.
import { z } from 'zod'
import type { AgentId } from '@shared/domain/agent-def'
import type { AgentEvent } from '@shared/domain/agent'
import type { UiBlock } from '@shared/domain/ui-dsl'
import type { Repositories } from '../../storage/repositories'
import type { Tool } from './types'
import { groundBlocks, presentInputSchema } from './ui-validate'

/** The minimal context runPresent needs: where to ground ids, where to emit, and which agent owns them. */
export interface PresentContext {
  repos: Repositories
  emit: (e: AgentEvent) => void
  agentId: AgentId
}

/**
 * Validate, ground, and emit the present tool's input. Returns the tool_result string for the model.
 * `input` is the already-zod-validated value (a single UiBlock or { blocks }); we normalize to a list,
 * ground each block (dropping unknown ids / emptied blocks), and emit a {type:'ui'} per survivor.
 */
export function runPresent(ctx: PresentContext, input: z.infer<typeof presentInputSchema>): string {
  const raw: UiBlock[] = 'blocks' in input ? input.blocks : [input]
  let emitted = 0
  for (const block of raw) {
    const grounded = groundBlocks(block, ctx.repos)
    if (!grounded) continue
    ctx.emit({ type: 'ui', block: grounded, agentId: ctx.agentId })
    emitted++
  }
  return `Presented ${emitted} block(s).`
}

const blockDescription =
  'A UI block, or { blocks: [...] }. Block shapes: ' +
  '{type:"section",title,children:[...]}; {type:"markdown",text}; {type:"stat",label,value}; ' +
  '{type:"email_card",threadId,messageId?,subject,from,date,snippet?,actions?}; ' +
  '{type:"checklist",title?,items:[{id,primary,secondary?,meta?,threadId?}],bulkActions:[...]}; ' +
  '{type:"button_row",actions:[...]}. ' +
  'An action is {kind:"open"|"archive"|"snooze"|"reply"|"tool",label,threadId?,messageId?,untilMs?,body?}. ' +
  'Every threadId/messageId MUST come from a tool result you actually read — fabricated ids are dropped.'

/**
 * present: render interactive DSL blocks. Dispatched by the runtime (kind:'present'); it has no `run`
 * because grounding needs the repos + the runtime's emit, which the present branch wires via runPresent.
 */
export const PRESENT_TOOL: Tool = {
  name: 'present',
  kind: 'present',
  description:
    'Render a rich, interactive list or overview (checklist / email cards / button row) for the user, ' +
    'with Open/Archive/Snooze/Reply actions. Use for overviews, lists, or "what needs me" — not for ' +
    'simple questions, which stay prose. Reference only real mail you have read.',
  inputSchema: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: ['section', 'markdown', 'stat', 'email_card', 'checklist', 'button_row'],
        description: 'The block type, when presenting a single block. ' + blockDescription
      },
      blocks: {
        type: 'array',
        description: 'Multiple blocks to render in order (alternative to a single inline block).',
        items: { type: 'object' }
      }
    }
  },
  zod: presentInputSchema
}
