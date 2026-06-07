// src/main/agent/tools/mutate-tools.ts — the 6 mutating/outward tools (archive/snooze/label/move/
// trash/send_reply) as Tool objects with kind:'mutate' and NO run: the runtime proposes-and-suspends
// these via ctx.proposeAndAwait. zod schemas + JSON-schema/description are verbatim from the old code.
import { z } from 'zod'
import type { Tool } from './types'

const threadId = { type: 'string', description: 'The thread id, e.g. from a search result.' }

export const ARCHIVE_THREAD_TOOL: Tool = {
  name: 'archive_thread',
  kind: 'mutate',
  description: "Propose archiving a thread (removed from inbox). Requires the user's approval.",
  inputSchema: { type: 'object', properties: { threadId }, required: ['threadId'] },
  zod: z.object({ threadId: z.string().min(1) })
}

export const SNOOZE_THREAD_TOOL: Tool = {
  name: 'snooze_thread',
  kind: 'mutate',
  description: "Propose snoozing a thread until a time. Requires the user's approval.",
  inputSchema: {
    type: 'object',
    properties: { threadId, untilMs: { type: 'number', description: 'Epoch ms to resurface the thread.' } },
    required: ['threadId', 'untilMs']
  },
  zod: z.object({ threadId: z.string().min(1), untilMs: z.number().int().positive() })
}

export const LABEL_THREAD_TOOL: Tool = {
  name: 'label_thread',
  kind: 'mutate',
  description: "Propose applying a label to a thread. Requires the user's approval.",
  inputSchema: {
    type: 'object',
    properties: { threadId, label: { type: 'string', description: 'The label name.' } },
    required: ['threadId', 'label']
  },
  zod: z.object({ threadId: z.string().min(1), label: z.string().min(1) })
}

export const MOVE_THREAD_TOOL: Tool = {
  name: 'move_thread',
  kind: 'mutate',
  description: "Propose moving a thread to a folder. Requires the user's approval.",
  inputSchema: {
    type: 'object',
    properties: { threadId, folder: { type: 'string', description: 'Destination folder name.' } },
    required: ['threadId', 'folder']
  },
  zod: z.object({ threadId: z.string().min(1), folder: z.string().min(1) })
}

export const TRASH_THREAD_TOOL: Tool = {
  name: 'trash_thread',
  kind: 'mutate',
  description: "Propose moving a thread to trash. Requires the user's approval.",
  inputSchema: { type: 'object', properties: { threadId }, required: ['threadId'] },
  zod: z.object({ threadId: z.string().min(1) })
}

export const SEND_REPLY_TOOL: Tool = {
  name: 'send_reply',
  kind: 'mutate',
  description:
    "Propose sending a reply to a thread. Requires the user's approval (the user reviews the body first).",
  inputSchema: {
    type: 'object',
    properties: { threadId, body: { type: 'string', description: 'The reply body to send.' } },
    required: ['threadId', 'body']
  },
  zod: z.object({ threadId: z.string().min(1), body: z.string().min(1) })
}

/** All mutate tools, in advertised order. */
export const MUTATE_TOOLS: Tool[] = [
  ARCHIVE_THREAD_TOOL,
  SNOOZE_THREAD_TOOL,
  LABEL_THREAD_TOOL,
  MOVE_THREAD_TOOL,
  TRASH_THREAD_TOOL,
  SEND_REPLY_TOOL
]
