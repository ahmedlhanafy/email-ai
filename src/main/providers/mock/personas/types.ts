import type { ProviderFamily, UnsubscribeInfo } from '@shared/domain/model'

/**
 * Demo personas. Each persona is a self-contained, statically-authored mailbox the user can spin up
 * from onboarding ("Explore a demo account") to demo the app without connecting a real inbox. The
 * AI features (labeling, brief, reply-need, companion) run live on this seed — only the mail itself
 * is mocked, never the intelligence.
 */

export interface PersonaProfile {
  email: string
  displayName: string
  /** all addresses that count as "me" (send-as / aliases) */
  aliases: string[]
}

export interface Persona {
  /** stable id, used as the DB `demo_persona` value and the IPC key. kebab-case. */
  id: string
  /** human label for the chooser, e.g. "CEO / Founder". */
  label: string
  /** one-line description shown under the label in the chooser. */
  blurb: string
  /** which provider face the demo account presents as (gmail vs outlook styling/labels). */
  family: ProviderFamily
  profile: PersonaProfile
  /** per-account signature (auto-inserted into compose); null = none. */
  signature: string | null
}

/**
 * One seed email. Mirrors the legacy `SeedSpec` in ../seed.ts but drops the per-message `provider`
 * (the persona fixes the family) and adds `toName/toEmail` (for sent/thread replies authored as the
 * persona) plus optional `unsubscribe` metadata (so newsletters are opt-out-able in the demo).
 */
export interface SeedSpec {
  /** provider-native message id, unique within the persona. e.g. 'ceo-12'. */
  id: string
  /** provider-native thread id; multiple specs sharing it form a conversation. e.g. 'ceo-t-3'. */
  thread: string
  fromName: string
  fromEmail: string
  /** recipient name; defaults to the persona's display name when omitted. */
  toName?: string
  /** recipient email; defaults to the persona's primary address when omitted. */
  toEmail?: string
  subject: string
  snippet: string
  body: string
  /** age relative to now, in ms (use the HOUR/DAY helpers from ./index). */
  agoMs: number
  isRead: boolean
  isStarred?: boolean
  /** well-known folder ('inbox' | 'sent' | 'archive' | 'spam' | 'trash' | 'important'); default 'inbox'. */
  folder?: string
  /**
   * Authoring-only documentation of how this message would be categorized. NOT applied to the mailbox:
   * the seed builder drops these so demo accounts never mint their own per-account category labels —
   * demo mail is categorized live by the global default AI label set instead (see ./index seedFor).
   */
  labels?: string[]
  /** parsed List-Unsubscribe metadata; set on newsletters/marketing so the unsubscriber demo lights up. */
  unsubscribe?: UnsubscribeInfo
}

/** A persona module: its identity + its authored inbox. */
export interface PersonaModule {
  persona: Persona
  messages: SeedSpec[]
}
