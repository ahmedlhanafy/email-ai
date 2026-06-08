import { z } from 'zod'
import type { Tool } from './types'

/** Validated input for ask_user. */
export const askInputSchema = z.object({
  question: z.string().min(1),
  suggestions: z.array(z.string().min(1)).max(4).optional()
})

/**
 * ask_user — pause the run to ask the user ONE clarifying question, then resume with their reply.
 *
 * kind:'ask' has no `run`: the runtime emits an 'ask' event and SUSPENDS (like propose+confirm) until
 * the renderer reports the user's answer via agent:answer. The answer comes back as this call's
 * tool_result, so the whole conversation stays in the model's context — unlike a fresh run, the agent
 * remembers what it asked. Use it sparingly, only when the answer genuinely changes what you do next
 * (e.g. "how far back should I look?"); never to confirm a mutating action (that is propose+confirm).
 */
export const ASK_USER_TOOL: Tool = {
  name: 'ask_user',
  kind: 'ask',
  description:
    'Ask the user ONE short clarifying question and wait for their reply before continuing. Optionally ' +
    'offer up to 4 quick-reply suggestions (e.g. "Last week", "Last month", "Last 3 months"). Use only ' +
    'when the answer changes what you do next; do not use it to confirm an action you are about to take.',
  inputSchema: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The single question to ask the user.' },
      suggestions: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional quick-reply chips (max 4). The user may also type a free-form answer.'
      }
    },
    required: ['question']
  },
  zod: askInputSchema
}
