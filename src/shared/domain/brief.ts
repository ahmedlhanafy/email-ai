import type { MessageId, ThreadId } from './ids'
import type { UiAction } from './ui-dsl'

/** Which section of the brief an item belongs to. */
export type BriefSlot = 'hero' | 'pending' | 'awaiting' | 'fyi'

/** One ranked, LLM-annotated item, always grounded in a real thread/message. */
export interface BriefItem {
  threadId: ThreadId
  messageId: MessageId
  /** crisp, action-oriented headline written by the LLM, grounded in the thread */
  title: string
  /** one-line "why it matters" / context; '' when none */
  summary: string
  /** display name (or email) of the most relevant correspondent */
  fromName: string
  slot: BriefSlot
  /** short reason tags, e.g. ['Needs reply','Blocking a teammate']; may be empty */
  reasonTags: string[]
  /** human urgency/deadline phrase e.g. 'Due end of day', or null */
  deadline: string | null
  /** suggested primary action verb e.g. 'Reply','Review','Sign','Respond' */
  actionVerb: string
  /** epoch ms of the message anchoring the wait (drives "waiting since" rendering) */
  waitingSince: number
  /** deterministic Stage-1 priority score (stable ordering / debug) */
  score: number
  /** grounded contextual actions (primarily a single primary 'link' CTA) extracted from the anchor message */
  actions?: UiAction[]
}

export interface Brief {
  /** epoch ms the brief was generated */
  generatedAt: number
  /** short time-of-day eyebrow, e.g. 'Friday Morning' */
  eyebrow: string
  /** 2-3 sentence editorial "morning brief" lede */
  lede: string
  /** the single most important item, or null when the inbox is calm */
  hero: BriefItem | null
  /** other items needing the user's action, ranked */
  pending: BriefItem[]
  /** threads the user is waiting on others to answer */
  awaiting: BriefItem[]
  /** low-priority FYI items */
  fyi: BriefItem[]
  counts: { total: number; pending: number; awaiting: number; fyi: number }
}

/** brief:get response. aiAvailable=false => renderer shows the "connect an AI model" empty state. */
export type BriefResult =
  | { aiAvailable: true; brief: Brief }
  | { aiAvailable: false }
