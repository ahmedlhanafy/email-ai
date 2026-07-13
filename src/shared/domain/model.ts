import type {
  AccountId,
  MessageId,
  ThreadId,
  LabelId,
  ProviderMessageId
} from './ids'

export type ProviderKind = 'mock-google' | 'mock-microsoft' | 'google' | 'microsoft'
export type ProviderFamily = 'google' | 'microsoft'

export function familyOf(kind: ProviderKind): ProviderFamily {
  return kind === 'google' || kind === 'mock-google' ? 'google' : 'microsoft'
}

export function isMock(kind: ProviderKind): boolean {
  return kind === 'mock-google' || kind === 'mock-microsoft'
}

export interface EmailAddress {
  name?: string
  email: string
}

export interface Account {
  id: AccountId
  kind: ProviderKind
  family: ProviderFamily
  email: string
  displayName: string
  /** All addresses that count as "me" for this account (send-as / aliases). */
  aliases: string[]
  /** Per-account signature, auto-inserted into compose. null = none. */
  signature: string | null
  createdAt: number
  /**
   * For a demo account, the persona it was seeded from (e.g. 'ceo'); null for every real account.
   * Drives the title-bar Demo controls and lets the provider registry keep demo mocks alive in
   * 'real' provider mode (while still dropping legacy dev mocks).
   */
  demoPersona: string | null
}

/**
 * Renderer-safe summary of a demo persona, surfaced by `demo:listPersonas` to drive the onboarding
 * chooser. The full persona (profile/signature/seed) lives main-side in providers/mock/personas.
 */
export interface DemoPersonaInfo {
  /** stable id used as the account's demoPersona value and the create key. */
  id: string
  label: string
  blurb: string
  /** which provider face the demo presents as. */
  family: ProviderFamily
}

/**
 * Lowercased set of every address that counts as "me" across the given accounts (primary + aliases).
 * Single source of truth for self-address detection (brief authorship, reply-need, new-mail dedupe).
 */
export function selfAddressSet(accounts: readonly Account[]): Set<string> {
  const set = new Set<string>()
  for (const a of accounts) {
    const add = (s: string): void => {
      const v = s.toLowerCase().trim()
      if (v) set.add(v)
    }
    add(a.email)
    for (const alias of a.aliases) add(alias)
  }
  return set
}

/** Whether `email` is one of `account`'s own addresses (primary or alias). */
export function isSelfAddress(email: string, account: Account): boolean {
  return selfAddressSet([account]).has(email.toLowerCase().trim())
}

export type LabelKind = 'system' | 'user' | 'folder' | 'category'
export type LabelSource = 'provider' | 'ai' | 'manual'

/**
 * Well-known mailbox FOLDERS (mutually-exclusive primary placement). These are the keys
 * usable for folder scoping in mail:listThreads. A subset of `WellKnown`.
 */
export type WellKnownFolder = 'inbox' | 'sent' | 'drafts' | 'archive' | 'trash' | 'spam'

/** All app-recognized well-known label identities (folders + cross-cutting markers). */
export type WellKnown = WellKnownFolder | 'starred' | 'important'

/** The well-known folder keys, runtime-iterable (e.g. for UI nav / validation). */
export const WELL_KNOWN_FOLDERS = [
  'inbox',
  'sent',
  'drafts',
  'archive',
  'trash',
  'spam'
] as const satisfies readonly WellKnownFolder[]

export interface Label {
  id: LabelId
  /** null = app-global label (e.g. AI categories shared across accounts). */
  accountId: AccountId | null
  name: string
  kind: LabelKind
  color: string | null
  wellKnown: WellKnown | null
  /** Free-text classification hint for AI categories; null for non-AI labels. */
  description: string | null
  /** Display/ordering rank within its group (lower = earlier). */
  sortOrder: number
}

export interface MessageLabel {
  labelId: LabelId
  name: string
  source: LabelSource
  /** AI confidence 0..1 when source = 'ai'. */
  confidence: number | null
  color: string | null
}

export interface Attachment {
  id: string
  filename: string
  mimeType: string
  size: number
}

/**
 * Unsubscribe metadata parsed from the RFC 2369 `List-Unsubscribe` header (and RFC 8058
 * `List-Unsubscribe-Post`). Present only for bulk/marketing mail that advertises a way to opt out;
 * absent (undefined) otherwise. Drives the unsubscriber sub-agent.
 */
export interface UnsubscribeInfo {
  /** https unsubscribe endpoint from List-Unsubscribe, if any. */
  httpUrl?: string
  /** mailto: unsubscribe address (without the `mailto:` scheme), if any. */
  mailto?: string
  /** Subject to use for a mailto unsubscribe (from the mailto query), if specified. */
  mailtoSubject?: string
  /** Body to use for a mailto unsubscribe (from the mailto query), if specified. */
  mailtoBody?: string
  /** true when List-Unsubscribe-Post advertises RFC 8058 one-click (`List-Unsubscribe=One-Click`). */
  oneClick: boolean
}

/** Per-message outcome of an unsubscribe attempt, returned by the `unsubscribe:execute` IPC. */
export interface UnsubscribeResult {
  messageId: MessageId
  /** sender label (name or email) for display */
  sender: string
  /** how the unsubscribe was attempted */
  method: 'one-click' | 'mailto' | 'link' | 'none'
  /** true when the opt-out was submitted (one-click POST 2xx / mailto sent); false on failure. */
  ok: boolean
  /** For 'link' (no automated path), the URL the user should open to finish opting out. */
  url?: string
  /** Short human explanation, e.g. "Submitted one-click opt-out" or "No unsubscribe link found". */
  detail: string
}

export interface Message {
  id: MessageId
  accountId: AccountId
  threadId: ThreadId
  providerId: ProviderMessageId
  internetMessageId: string | null
  from: EmailAddress
  to: EmailAddress[]
  cc: EmailAddress[]
  subject: string
  snippet: string
  bodyText: string
  bodyHtml: string | null
  /** epoch milliseconds */
  date: number
  isRead: boolean
  isStarred: boolean
  /** primary placement (well-known folder name or provider folder label) */
  folder: string
  labels: MessageLabel[]
  attachments: Attachment[]
  hasEmbedding: boolean
  /** Parsed List-Unsubscribe metadata; undefined when the message advertises no opt-out. */
  unsubscribe?: UnsubscribeInfo
}

export interface Thread {
  id: ThreadId
  accountId: AccountId
  subject: string
  participants: EmailAddress[]
  lastDate: number
  messageCount: number
  unreadCount: number
  snippet: string
  labels: MessageLabel[]
  /** epoch ms the thread is snoozed until (>now ⇒ hidden from non-snoozed listings); null when not snoozed. */
  snoozeUntil: number | null
}

/** How a draft was started; drives reply/forward header behavior on send. */
export type DraftMode = 'new' | 'reply' | 'forward'

/** Canonical compose draft shape returned to the renderer. */
export interface Draft {
  id: string
  accountId: AccountId
  /** set once the draft has been synced to the provider, else null */
  providerDraftId: string | null
  mode: DraftMode
  /** reply/forward target thread, else null */
  threadId: ThreadId | null
  /** canonical message id being replied to, else null */
  inReplyToMessageId: MessageId | null
  to: EmailAddress[]
  cc: EmailAddress[]
  bcc: EmailAddress[]
  subject: string
  bodyText: string
  bodyHtml: string | null
  attachments: Attachment[]
  updatedAt: number
  createdAt: number
}

/** AI auto-label taxonomy (system categories). Each maps to a Label with kind='system'. */
export const AI_LABELS = [
  'Action needed',
  'Awaiting reply',
  'FYI',
  'Newsletter',
  'Receipt',
  'Meeting',
  'Social'
] as const

/**
 * AI labels are now a DYNAMIC, user-editable taxonomy, so a category name is just a string.
 * (The AI_LABELS tuple + AI_LABEL_COLORS record below are kept verbatim for heuristics.ts's
 * offline fallback to the 7 built-ins.)
 */
export type AiLabelName = string

/**
 * The fixed catch-all category. Always present, seeded last, and protected from deletion: every
 * message the classifier can't place into a more specific category lands here, so the taxonomy is
 * never left without a valid target. Referenced by name (case-insensitive) wherever the labeler or
 * repo needs to resolve the fallback.
 */
export const OTHER_AI_LABEL_NAME = 'Other'

export const AI_LABEL_COLORS: Record<(typeof AI_LABELS)[number], string> = {
  'Action needed': '#e5484d',
  'Awaiting reply': '#f5a623',
  FYI: '#6e7681',
  Newsletter: '#a371f7',
  Receipt: '#3fb950',
  Meeting: '#4a9eff',
  Social: '#db61a2'
}

/** A user-editable AI classification label, backed by a labels row (kind='category'). */
export interface AiLabelDef {
  id: LabelId
  name: string
  description: string
  color: string
  sortOrder: number
  builtin: boolean
}

/**
 * The 7 built-in AI categories, in seed order, each with the description the LLM uses to classify.
 * Colors derive from AI_LABEL_COLORS.
 */
export const DEFAULT_AI_LABELS: ReadonlyArray<{
  name: string
  color: string
  description: string
}> = [
  {
    name: 'Action needed',
    color: AI_LABEL_COLORS['Action needed'],
    description:
      'Recipient must do, decide, approve, or reply. Requests, approvals, decisions, deadlines the recipient owns. e.g. approve the Q3 budget by Friday.'
  },
  {
    name: 'Awaiting reply',
    color: AI_LABEL_COLORS['Awaiting reply'],
    description:
      'Recipient already acted and now waits on the other party. e.g. pending your sign-off, we are waiting to hear back.'
  },
  {
    name: 'Meeting',
    color: AI_LABEL_COLORS.Meeting,
    description:
      'Calendar invite, sync, standup, or reschedule. Tag as Meeting even if it has action items. e.g. 1:1 Friday 3pm.'
  },
  {
    name: 'Receipt',
    color: AI_LABEL_COLORS.Receipt,
    description:
      'Transactional or automated: order, invoice, payment, password reset. e.g. Order #123 shipped.'
  },
  {
    name: 'Newsletter',
    color: AI_LABEL_COLORS.Newsletter,
    description:
      'Bulk digest or marketing email; an unsubscribe link is usually present. e.g. weekly digest.'
  },
  {
    name: 'Social',
    color: AI_LABEL_COLORS.Social,
    description:
      'Casual, personal, or social-network notification. e.g. grab coffee?, a LinkedIn notification.'
  },
  {
    name: 'FYI',
    color: AI_LABEL_COLORS.FYI,
    description: 'Informational only, fits no other category, no action required.'
  },
  {
    // Fixed catch-all (see OTHER_AI_LABEL_NAME): the explicit target when nothing else fits directly.
    // Seeded last so it sorts to the end of the taxonomy.
    name: OTHER_AI_LABEL_NAME,
    color: '#8b949e',
    description: 'None of the other categories fit directly. The catch-all fallback.'
  }
]
