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

export type AiLabelName = (typeof AI_LABELS)[number]

export const AI_LABEL_COLORS: Record<AiLabelName, string> = {
  'Action needed': '#e5484d',
  'Awaiting reply': '#f5a623',
  FYI: '#6e7681',
  Newsletter: '#a371f7',
  Receipt: '#3fb950',
  Meeting: '#4a9eff',
  Social: '#db61a2'
}
