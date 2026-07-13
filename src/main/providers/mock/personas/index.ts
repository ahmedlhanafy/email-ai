import { asProviderMessageId, asProviderThreadId } from '@shared/domain/ids'
import type { DemoPersonaInfo } from '@shared/domain/model'
import type { NormalizedMessage } from '../../types'
import type { Persona, PersonaModule, SeedSpec } from './types'
import * as ceo from './ceo'
import * as cto from './cto'
import * as engineer from './engineer'
import * as celebrity from './celebrity'

/**
 * Registry of the statically-authored demo personas. Each module exports a `persona` (identity) and a
 * `messages` array (its seeded inbox). The onboarding chooser lists them; the provider registry seeds a
 * demo account's MockProvider from `seedFor(personaId)`.
 */
const MODULES: PersonaModule[] = [ceo, cto, engineer, celebrity]

export const PERSONAS: Persona[] = MODULES.map((m) => m.persona)

/** Renderer-safe summaries for the onboarding chooser (no profile/seed leaked). */
export function listPersonas(): DemoPersonaInfo[] {
  return PERSONAS.map((p) => ({ id: p.id, label: p.label, blurb: p.blurb, family: p.family }))
}

export function personaById(id: string): Persona | undefined {
  return PERSONAS.find((p) => p.id === id)
}

/** Map one authored SeedSpec into the provider-native NormalizedMessage the mock mailbox serves. */
function specToNormalized(s: SeedSpec, persona: Persona, now: number): NormalizedMessage {
  const me = persona.profile.email
  const domain = persona.family === 'google' ? 'mail.gmail.com' : 'outlook.com'
  return {
    providerId: asProviderMessageId(s.id),
    providerThreadId: asProviderThreadId(s.thread),
    internetMessageId: `<${s.id}@${domain}>`,
    from: { name: s.fromName, email: s.fromEmail },
    to: s.toEmail ? [{ name: s.toName, email: s.toEmail }] : [{ email: me }],
    cc: [],
    subject: s.subject,
    snippet: s.snippet,
    bodyText: s.body,
    bodyHtml: null,
    date: now - s.agoMs,
    isRead: s.isRead,
    isStarred: s.isStarred ?? false,
    folder: s.folder ?? 'inbox',
    // Deliberately DROP the authored provider labels: surfacing them would mint per-account category
    // rows (Engineering/Finance/CATEGORY_*/…) that clutter the sidebar with demo-only labels. Demo mail
    // instead relies on the global default AI category set (applied live by the labeler) plus whatever
    // labels the user already has. `s.labels` is kept on the spec only as authoring documentation.
    labels: [],
    attachments: [],
    ...(s.unsubscribe ? { unsubscribe: s.unsubscribe } : {})
  }
}

/** Build the seeded inbox (newest-first dates relative to now) for a persona; [] when unknown. */
export function seedFor(personaId: string): NormalizedMessage[] {
  const mod = MODULES.find((m) => m.persona.id === personaId)
  if (!mod) return []
  const now = Date.now()
  return mod.messages.map((s) => specToNormalized(s, mod.persona, now))
}
