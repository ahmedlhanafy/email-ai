import { asProviderMessageId, asProviderThreadId, newAccountId } from '@shared/domain/ids'
import { familyOf, type ProviderKind } from '@shared/domain/model'
import type { AppContainer } from '../../core/service-container'
import type { MailAccountConfig } from '../../providers/provider-registry'
import { listPersonas, personaById } from '../../providers/mock/personas'
import type { Persona } from '../../providers/mock/personas/types'
import { MockProvider } from '../../providers/mock/mock-provider'
import type { NormalizedMessage } from '../../providers/types'

/**
 * Demo-mode handlers. A demo account is a mock-* provider seeded with a persona's static inbox so the
 * app can be demoed without connecting a real mailbox — the AI features run live on the seed. The
 * "Generate new email" control injects a fresh AI-written inbound that arrives through the normal sync
 * path. Mirrors the accounts:add wiring (signIn is a no-op for mocks; backfill + watch follow).
 */
export function registerDemoHandlers(c: AppContainer): void {
  const repos = c.repos

  c.registry.handle('demo:listPersonas', () => listPersonas())

  c.registry.handle('demo:create', async ({ personaId }) => {
    const persona = personaById(personaId)
    if (!persona) throw new Error(`unknown demo persona: ${personaId}`)

    const id = newAccountId()
    const kind: ProviderKind = persona.family === 'google' ? 'mock-google' : 'mock-microsoft'
    const cfg: MailAccountConfig = {
      id,
      kind,
      email: persona.profile.email,
      displayName: persona.profile.displayName,
      aliases: persona.profile.aliases,
      demoPersona: persona.id
    }

    // providerFor builds (and caches) the seeded MockProvider; signIn() resolves the canned identity.
    const provider = c.providers.providerFor(cfg)
    const profile = await provider.signIn()

    repos.accounts.upsert({
      id,
      kind,
      family: familyOf(kind),
      email: profile.email,
      displayName: profile.displayName,
      aliases: profile.aliases,
      signature: persona.signature,
      createdAt: Date.now(),
      demoPersona: persona.id
    })
    const account = repos.accounts.get(id)
    if (!account) throw new Error('failed to persist demo account')

    // Same path as a real account: backfill the seed, then attach the live watcher so runtime injections
    // get polled. The syncing guard prevents the watcher's first tick overlapping the backfill.
    void c.sync
      .syncAccount(id, provider)
      .catch((e) => c.logger.error(`demo backfill failed for ${persona.id}`, e))
    c.sync.watchAccount(id, provider)

    return account
  })

  c.registry.handle('demo:injectEmail', async ({ accountId, prompt }) => {
    const account = repos.accounts.get(accountId)
    if (!account || !account.demoPersona) throw new Error('not a demo account')
    const persona = personaById(account.demoPersona)
    if (!persona) throw new Error(`unknown demo persona: ${account.demoPersona}`)

    const cfg: MailAccountConfig = {
      id: account.id,
      kind: account.kind,
      email: account.email,
      displayName: account.displayName,
      aliases: account.aliases,
      demoPersona: account.demoPersona
    }
    const provider = c.providers.providerFor(cfg)
    if (!(provider instanceof MockProvider)) throw new Error('demo account has no mock provider')

    const msg = await generateDemoEmail(c, persona, prompt)
    provider.injectMessage(msg)

    // Commit it through the normal incremental path → changeset → UI + labeler/brief/reply-need.
    void c.sync
      .syncAccount(account.id, provider)
      .catch((e) => c.logger.error('demo inject sync failed', e))

    return { ok: true as const }
  })
}

interface GeneratedEmail {
  fromName: string
  fromEmail: string
  subject: string
  body: string
}

const GEN_SCHEMA = {
  type: 'object',
  properties: {
    fromName: { type: 'string', description: 'sender display name' },
    fromEmail: { type: 'string', description: 'sender email address' },
    subject: { type: 'string' },
    body: { type: 'string', description: 'the email body, plain text, may use \\n for paragraphs' }
  },
  required: ['fromName', 'fromEmail', 'subject', 'body']
} as const

/** Ask the writer model for one realistic inbound email for this persona; template-fallback on no backend. */
async function generateDemoEmail(
  c: AppContainer,
  persona: Persona,
  prompt: string | undefined
): Promise<NormalizedMessage> {
  const seq = `${Date.now()}-${Math.floor(Math.random() * 100000)}`
  const id = `demo-${persona.id}-${seq}`

  const system =
    `You write ONE realistic inbound email that has just landed in the inbox of ` +
    `${persona.profile.displayName} <${persona.profile.email}>, who is a ${persona.label}. ` +
    `${persona.blurb}\n\n` +
    `The email is FROM someone else in their world (a colleague, client, service, or contact) — ` +
    `NEVER from ${persona.profile.email}. Make the sender, subject, and body specific and believable ` +
    `(real-sounding names, numbers, dates). Keep the body under ~120 words. ` +
    `Respond with ONLY a JSON object matching the schema.`
  const user = prompt?.trim()
    ? `The email should be about: ${prompt.trim()}`
    : `Choose a plausible, varied topic appropriate to this persona's day.`

  let gen: GeneratedEmail | null = null
  try {
    const raw = await c.ai.chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ],
      {
        json: true,
        jsonSchema: GEN_SCHEMA as unknown as Record<string, unknown>,
        role: 'writer',
        feature: 'composeAssist',
        temperature: 0.8,
        maxTokens: 600
      }
    )
    gen = parseGenerated(raw)
  } catch (e) {
    c.logger.warn('demo email generation fell back to template', e)
  }

  const email = gen ?? fallbackEmail(persona, prompt)
  return toNormalized(email, persona, id)
}

/** Tolerant JSON parse (strips code fences / surrounding prose) → validated GeneratedEmail or null. */
function parseGenerated(raw: string): GeneratedEmail | null {
  const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    const o = JSON.parse(cleaned.slice(start, end + 1)) as Partial<GeneratedEmail>
    if (
      typeof o.fromName === 'string' &&
      typeof o.fromEmail === 'string' &&
      typeof o.subject === 'string' &&
      typeof o.body === 'string' &&
      o.fromEmail.includes('@')
    ) {
      return { fromName: o.fromName, fromEmail: o.fromEmail, subject: o.subject, body: o.body }
    }
  } catch {
    /* fall through */
  }
  return null
}

function fallbackEmail(persona: Persona, prompt: string | undefined): GeneratedEmail {
  const topic = prompt?.trim() || 'a quick question for you'
  return {
    fromName: 'Jordan Avery',
    fromEmail: 'jordan.avery@contacts.example.com',
    subject: prompt?.trim() ? `Re: ${topic}` : 'Following up',
    body:
      `Hi ${persona.profile.displayName.split(' ')[0]},\n\n` +
      `Wanted to reach out about ${topic}. Let me know your thoughts when you get a moment.\n\n` +
      `Thanks,\nJordan`
  }
}

function toNormalized(e: GeneratedEmail, persona: Persona, id: string): NormalizedMessage {
  const domain = persona.family === 'google' ? 'mail.gmail.com' : 'outlook.com'
  const snippet = e.body.replace(/\s+/g, ' ').trim().slice(0, 100)
  return {
    providerId: asProviderMessageId(id),
    providerThreadId: asProviderThreadId(`${id}-t`),
    internetMessageId: `<${id}@${domain}>`,
    from: { name: e.fromName, email: e.fromEmail },
    to: [{ email: persona.profile.email }],
    cc: [],
    subject: e.subject,
    snippet,
    bodyText: e.body,
    bodyHtml: null,
    date: Date.now(),
    isRead: false,
    isStarred: false,
    folder: 'inbox',
    labels: [],
    attachments: []
  }
}
