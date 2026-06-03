import { asProviderMessageId, asProviderThreadId } from '@shared/domain/ids'
import type { NormalizedMessage } from '../types'

const HOUR = 3600_000
const DAY = 24 * HOUR

interface SeedSpec {
  provider: 'google' | 'microsoft'
  id: string
  thread: string
  fromName: string
  fromEmail: string
  subject: string
  snippet: string
  body: string
  agoMs: number
  isRead: boolean
  isStarred?: boolean
  folder?: string
  labels?: string[]
}

/** The shared "Lumen" demo storyline, split across the two mock accounts. */
const SEED: SeedSpec[] = [
  // ---- Gmail account ----
  {
    provider: 'google',
    id: 'g-1',
    thread: 'gt-1',
    fromName: 'Marcus Webb',
    fromEmail: 'marcus@webbproperties.com',
    subject: 'Lease renewal — deposit question',
    snippet: 'the $2,400 deposit will be applied to the first month…',
    body: 'Hi Ahmed,\n\nGood news on the lease renewal. To confirm: the $2,400 deposit will be applied to your first month, but I need you to confirm in writing before Friday so I can update the paperwork. Let me know.\n\nThanks,\nMarcus',
    agoMs: 5 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT', 'CATEGORY_UPDATES']
  },
  {
    provider: 'google',
    id: 'g-2',
    thread: 'gt-2',
    fromName: 'Priya Nair',
    fromEmail: 'priya@acme.com',
    subject: 'Standup moved to 11:00',
    snippet: "Heads up — I'm pushing tomorrow's standup to 11:00…",
    body: "Heads up — I'm pushing tomorrow's standup to 11:00 so we can include the design review. Calendar updated.",
    agoMs: 1 * DAY,
    isRead: true,
    folder: 'sent'
  },
  {
    provider: 'google',
    id: 'g-3',
    thread: 'gt-3',
    fromName: 'Dana Cole',
    fromEmail: 'dana@acme.com',
    subject: 'Can you review the deck before Thurs?',
    snippet: 'Would love your eyes on the Q3 deck before Thursday…',
    body: 'Hi Ahmed — would love your eyes on the Q3 deck before Thursday. Especially slides 4–6 on the projections. No rush but Thursday is the hard deadline. Thanks!',
    agoMs: 1 * DAY + 2 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    provider: 'google',
    id: 'g-4',
    thread: 'gt-4',
    fromName: 'Latent Space',
    fromEmail: 'newsletter@latent.space',
    subject: 'Weekly digest: AI engineering',
    snippet: 'This week: on-device inference, eval harnesses, and…',
    body: 'This week in AI engineering: on-device inference is having a moment, new eval harnesses, and a deep dive on retrieval. Read online.',
    agoMs: 2 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS']
  },
  {
    provider: 'google',
    id: 'g-5',
    thread: 'gt-5',
    fromName: 'Google',
    fromEmail: 'no-reply@accounts.google.com',
    subject: 'Security alert: new sign-in',
    snippet: 'A new sign-in to your Google Account on a Mac…',
    body: 'We noticed a new sign-in to your Google Account on a Mac device. If this was you, no action is needed.',
    agoMs: 2 * DAY + 5 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    provider: 'google',
    id: 'g-6',
    thread: 'gt-6',
    fromName: 'Delta Air Lines',
    fromEmail: 'no-reply@delta.com',
    subject: 'Flight itinerary DL482 — SEA to JFK',
    snippet: 'Your upcoming trip: DL482 departing SEA 7:45 AM…',
    body: 'Your upcoming trip details: Flight DL482 departing SEA 7:45 AM arriving JFK 4:10 PM. Confirmation HXR29P. Check in 24 hours before departure.',
    agoMs: 3 * DAY,
    isRead: true,
    folder: 'important',
    labels: ['IMPORTANT', 'CATEGORY_UPDATES']
  },
  {
    provider: 'google',
    id: 'g-7',
    thread: 'gt-7',
    fromName: 'GitHub',
    fromEmail: 'notifications@github.com',
    subject: '[lumen] CI passed on #214',
    snippet: 'All checks have passed on pull request #214…',
    body: 'All checks have passed on pull request #214 "wire sync engine to storage". Ready to merge.',
    agoMs: 3 * DAY + 6 * HOUR,
    isRead: true,
    folder: 'spam',
    labels: ['CATEGORY_PROMOTIONS']
  },

  // ---- Outlook account ----
  {
    provider: 'microsoft',
    id: 'm-1',
    thread: 'mt-1',
    fromName: 'Northwind Billing',
    fromEmail: 'billing@northwind.com',
    subject: 'Re: Q1 invoice #1042 overdue',
    snippet: 'Payment of $4,820 is now 3 days past due…',
    body: 'This is a reminder that payment of $4,820 for invoice #1042 is now 3 days past due. Please remit payment or contact us to arrange terms.',
    agoMs: 6 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Finance']
  },
  {
    provider: 'microsoft',
    id: 'm-2',
    thread: 'mt-2',
    fromName: 'Figma',
    fromEmail: 'receipts@figma.com',
    subject: 'Your Figma receipt — $144.00',
    snippet: 'Thanks for your payment of $144.00 for the…',
    body: 'Thanks for your payment of $144.00 for the Figma Organization plan, billed annually. View or download your receipt.',
    agoMs: 1 * DAY + 1 * HOUR,
    isRead: true,
    folder: 'sent items',
    labels: ['Finance']
  },
  {
    provider: 'microsoft',
    id: 'm-3',
    thread: 'mt-3',
    fromName: 'Sam Ortiz',
    fromEmail: 'sam.ortiz@outlook.com',
    subject: 'Lunch Friday?',
    snippet: 'Want to grab lunch Friday around 12:30?…',
    body: 'Hey! Want to grab lunch Friday around 12:30? Thinking that ramen place near your office. Let me know.',
    agoMs: 2 * DAY + 3 * HOUR,
    isRead: true,
    folder: 'junk email'
  },
  {
    provider: 'microsoft',
    id: 'm-4',
    thread: 'mt-4',
    fromName: 'Acme Legal',
    fromEmail: 'legal@acme.com',
    subject: 'Contract signed — countersignature needed',
    snippet: 'The vendor has signed. We need your countersignature…',
    body: 'The vendor has signed the MSA. We need your countersignature to execute. Please review the final PDF and sign via the portal by end of week.',
    agoMs: 4 * DAY,
    isRead: false,
    folder: 'inbox',
    labels: ['Legal']
  },
  {
    provider: 'microsoft',
    id: 'm-5',
    thread: 'mt-5',
    fromName: 'Priya Nair',
    fromEmail: 'priya@acme.com',
    subject: 'Welcome to the team 🎉',
    snippet: 'So glad to have you onboard! Here are a few links…',
    body: 'So glad to have you onboard! Here are a few links to get started: the handbook, the org chart, and your first-week checklist. Reach out anytime.',
    agoMs: 5 * DAY,
    isRead: true,
    folder: 'archive'
  }
]

export function buildSeed(provider: 'google' | 'microsoft', me: string): NormalizedMessage[] {
  const now = Date.now()
  return SEED.filter((s) => s.provider === provider).map((s) => ({
    providerId: asProviderMessageId(s.id),
    providerThreadId: asProviderThreadId(s.thread),
    internetMessageId: `<${s.id}@${provider === 'google' ? 'mail.gmail.com' : 'outlook.com'}>`,
    from: { name: s.fromName, email: s.fromEmail },
    to: [{ email: me }],
    cc: [],
    subject: s.subject,
    snippet: s.snippet,
    bodyText: s.body,
    bodyHtml: null,
    date: now - s.agoMs,
    isRead: s.isRead,
    isStarred: s.isStarred ?? false,
    folder: s.folder ?? 'inbox',
    labels: s.labels ?? [],
    attachments: []
  }))
}

/** A synthetic "new mail" used by the live simulator to demonstrate incremental sync. */
export function syntheticArrival(provider: 'google' | 'microsoft', me: string, n: number): NormalizedMessage {
  const senders = [
    { name: 'Jordan Lee', email: 'jordan@acme.com', subject: 'Quick question on the roadmap' },
    { name: 'Calendar', email: 'calendar@acme.com', subject: 'Invitation: 1:1 sync' },
    { name: 'AWS', email: 'no-reply@aws.amazon.com', subject: 'Your monthly cost report' }
  ]
  const s = senders[n % senders.length]
  const id = `${provider === 'google' ? 'g' : 'm'}-new-${n}`
  return {
    providerId: asProviderMessageId(id),
    providerThreadId: asProviderThreadId(`${id}-t`),
    internetMessageId: `<${id}@x>`,
    from: { name: s.name, email: s.email },
    to: [{ email: me }],
    cc: [],
    subject: s.subject,
    snippet: `${s.subject} — just now`,
    bodyText: `${s.subject}.\n\nThis just arrived to demonstrate live incremental sync.`,
    bodyHtml: null,
    date: Date.now(),
    isRead: false,
    isStarred: false,
    folder: 'inbox',
    labels: [],
    attachments: []
  }
}
