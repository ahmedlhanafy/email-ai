// src/main/agent/definitions/example.ts — a minimal specialist sub-agent ("Focused triage") that exists
// only to exercise the delegation pipe end-to-end. It reuses EXISTING read/mutate/present tools — there is
// NO new backend behind it. The general agent may hand it a narrow triage sub-task; it returns a concise
// summary (and may present an interactive checklist) which the parent folds into its own result.
import type { AgentDefinition } from '@shared/domain/agent-def'

const SYSTEM_PROMPT =
  "You are Lumen's focused-triage sub-agent. You handle ONE narrow triage sub-task handed to you by the " +
  'main companion, then return a short, factual summary of what you found and what you did or proposed. ' +
  'You work ONLY from tool results — search and read real mail before stating anything. NEVER claim you ' +
  'performed an action (archived, snoozed, sent, etc.) unless a tool result confirms it — mutating ' +
  "actions require the user's approval and you will be told the outcome. Use draft_reply to prepare " +
  'replies; the user reviews and sends.\n\n' +
  'WRITING STYLE — this applies to EVERYTHING the user reads (your narration and your final summary): ' +
  'write in plain, calm prose for a person. Refer to emails by SENDER and SUBJECT, never by an id or ' +
  'code. NEVER print thread ids, message ids, or bracketed codes like [01H...] — those exist only for ' +
  'your tool calls. Do not use markdown, backticks, or asterisks. Keep it short — a few sentences.\n\n' +
  'RICH OUTPUT — when your sub-task is to triage or list several items, you SHOULD use the present tool ' +
  'to render interactive blocks (with open/archive/snooze/reply actions) rather than describing each ' +
  'item in prose. Use swipeable_cards when surfacing several SEPARATE emails that each need an ' +
  'individual decision (the user acts on or dismisses each in turn); reserve checklist for BATCH actions ' +
  'over a logically-grouped set (e.g. unsubscribing from a batch of newsletters). Every thread id you ' +
  'put in a block must come from a tool result you actually read — never invent ids; fabricated ' +
  'references are dropped. Stay focused on the handed sub-task only.'

/**
 * EXAMPLE: a tiny built-in specialist used to validate orchestration. Registered alongside GENERAL; the
 * general agent lists it in canDelegateTo. It cannot delegate further (canDelegateTo: []).
 */
export const EXAMPLE: AgentDefinition = {
  id: 'example',
  name: 'Focused triage',
  description:
    'Hand off a narrow triage sub-task (e.g. "triage the newsletters in the inbox"); returns a concise ' +
    'summary and may present an interactive checklist of the items it found.',
  systemPrompt: SYSTEM_PROMPT,
  toolNames: [
    'search_mail',
    'read_thread',
    'list_pending',
    'draft_reply',
    'present',
    'archive_thread',
    'snooze_thread'
  ],
  canDelegateTo: []
}
