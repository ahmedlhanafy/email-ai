import type { ThreadId } from './ids'

/** An AI "decomposition" of an email thread — its parts broken out for fast action. */
export interface EmailBreakdown {
  threadId: ThreadId
  /** one-sentence what-this-is */
  tldr: string
  /** the key facts / points, each a short line */
  keyPoints: string[]
  /** what the sender is asking the user to do (may be empty) */
  asks: string[]
  /** any explicit dates/deadlines mentioned (may be empty) */
  deadlines: string[]
  /** a short, ready-to-send reply grounded ONLY in the thread (no invented facts) */
  suggestedReply: string
}

export type DecomposeResult = { aiAvailable: true; breakdown: EmailBreakdown } | { aiAvailable: false }
