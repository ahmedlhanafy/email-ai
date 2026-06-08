// src/main/ai/thread-context.ts — shared thread-context assembly for AI prompts. Both the reply and
// decompose paths pack the most-recent message bodies into a budgeted block; keep that single trimmer
// here so the budgets and trimming order can't drift between features.
import type { Message } from '@shared/domain/model'

/** Per-message body cap, message count, and total budget (chars) for packed thread context. */
export const PER_MESSAGE_CHARS = 1200
export const RECENT_MESSAGES = 6
export const CONTEXT_BUDGET = 6000

/**
 * Subject-optional thread context: the most-recent message bodies, oldest-first, trimmed to the
 * context budget. We walk newest-first so when we hit the budget we keep the most relevant (latest)
 * turns, then re-order oldest-first for natural reading order in the prompt.
 */
export function buildThreadContext(messages: Message[], opts?: { includeSubject?: boolean }): string {
  const recent = messages.slice(-RECENT_MESSAGES)
  const parts: string[] = []
  let used = 0
  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i]
    const from = m.from.name ?? m.from.email
    const date = new Date(m.date).toISOString()
    const body = (m.bodyText || m.snippet || '').replace(/\s+/g, ' ').trim().slice(0, PER_MESSAGE_CHARS)
    const head = opts?.includeSubject ? `Subject: ${m.subject || '(no subject)'}\n` : ''
    const block = `${head}From: ${from}\nDate: ${date}\n${body}`
    if (used + block.length > CONTEXT_BUDGET && parts.length > 0) break
    used += block.length
    parts.unshift(block)
  }
  return parts.join('\n\n---\n\n')
}
