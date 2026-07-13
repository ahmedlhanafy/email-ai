import type { Persona, SeedSpec } from './types'

const HOUR = 3600_000
const DAY = 24 * HOUR

export const persona: Persona = {
  id: 'ceo',
  label: 'CEO / Founder',
  blurb: 'Investor updates, board prep, fundraising, exec hiring, press, and customer escalations.',
  family: 'google',
  profile: {
    email: 'alex.rivera@northwind.io',
    displayName: 'Alex Rivera',
    aliases: ['alex.rivera@northwind.io', 'alex@northwind.io']
  },
  signature: 'Alex Rivera\nFounder & CEO, Northwind'
}

export const messages: SeedSpec[] = [
  // ── THREAD: board deck review (ceo-t-board) ───────────────────────────────
  {
    id: 'ceo-1',
    thread: 'ceo-t-board',
    fromName: 'Dana Okafor',
    fromEmail: 'dana@meridianvc.com',
    subject: 'Board deck — needs your sign-off before Thursday',
    snippet: 'Reviewed the draft, two slides need numbers from you',
    body: 'Alex,\n\nWent through the v3 board deck tonight. Strong narrative overall. Two gaps before we send to the full board Thursday 9am:\n\n1. Slide 7 (Net Revenue Retention) — the 118% figure doesn\'t reconcile with last quarter\'s 124%. Can you confirm which is right?\n2. Slide 12 — we need the updated cash runway with the new hires baked in.\n\nCan you get me edits by Wednesday EOD? I want to pre-read the deck before the meeting.\n\nDana',
    agoMs: 5 * HOUR,
    isRead: false,
    isStarred: true,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-2',
    thread: 'ceo-t-board',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Dana Okafor',
    toEmail: 'dana@meridianvc.com',
    subject: 'Re: Board deck — needs your sign-off before Thursday',
    snippet: 'On it — NRR is 121%, will fix slide 7 tonight',
    body: 'Dana,\n\nGood catches. The 118% was a stale paste — the reconciled number is 121% (the 124% last quarter included a one-time annual prepay that churned). I\'ll correct slide 7.\n\nRunway: Priya is finalizing the model with the 6 new heads. I\'ll have slide 12 to you by Wednesday noon, ahead of EOD.\n\nAlex',
    agoMs: 4 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'ceo-3',
    thread: 'ceo-t-board',
    fromName: 'Dana Okafor',
    fromEmail: 'dana@meridianvc.com',
    subject: 'Re: Board deck — needs your sign-off before Thursday',
    snippet: 'Perfect. Also add a slide on the enterprise pipeline',
    body: 'Great, that reconciles cleanly. One more ask — can you add a single slide on the enterprise pipeline? The other partners will want to see how the Helix and Forge deals are tracking.\n\nKeep it light, one waterfall chart is fine.\n\nDana',
    agoMs: 3 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },

  // ── THREAD: term sheet / fundraising (ceo-t-term) ─────────────────────────
  {
    id: 'ceo-4',
    thread: 'ceo-t-term',
    fromName: 'Marcus Bell',
    fromEmail: 'marcus.bell@summitgrowth.com',
    subject: 'Northwind — revised term sheet attached',
    snippet: 'Bumped the valuation, one change on the option pool',
    body: 'Alex,\n\nGreat to reconnect Friday. Per our conversation, attached is the revised term sheet:\n\n• Pre-money: $84M (up from $78M)\n• Round size: $22M\n• Option pool: 12% post-money refresh\n\nThe pool is the one item I\'d push you on — we think 12% is right for the next 18 months of hiring. Happy to walk through it.\n\nCan we get a signature this week? We\'d love to lead.\n\nMarcus',
    agoMs: 1 * DAY,
    isRead: false,
    isStarred: true,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-5',
    thread: 'ceo-t-term',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Marcus Bell',
    toEmail: 'marcus.bell@summitgrowth.com',
    subject: 'Re: Northwind — revised term sheet attached',
    snippet: 'Valuation works, but 12% pool is too dilutive',
    body: 'Marcus,\n\nThe valuation bump is appreciated and the round size works. The sticking point is the 12% pool — that\'s ~3 points of extra dilution on the founders before we\'ve even closed.\n\nI can get behind 9% with a top-up provision if we exceed the hiring plan. Let me loop in my co-founder and counsel; can we talk Tuesday 2pm PT?\n\nAlex',
    agoMs: 20 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'ceo-6',
    thread: 'ceo-t-term',
    fromName: 'Marcus Bell',
    fromEmail: 'marcus.bell@summitgrowth.com',
    subject: 'Re: Northwind — revised term sheet attached',
    snippet: 'Tuesday 2pm works. We can meet you at 10%',
    body: 'Tuesday 2pm PT is on my calendar.\n\nPreview so we don\'t waste the call: we can come to 10% with the top-up you described, capped at one additional point if you blow past plan. I think that\'s a fair place to land.\n\nLook forward to it.\n\nMarcus',
    agoMs: 14 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },

  // ── THREAD: VP Eng hiring loop (ceo-t-vpe) ────────────────────────────────
  {
    id: 'ceo-7',
    thread: 'ceo-t-vpe',
    fromName: 'Sam Lindqvist',
    fromEmail: 'sam.lindqvist@gmail.com',
    subject: 'Thanks for the conversation — and a question',
    snippet: 'Really enjoyed meeting the team, one thing on scope',
    body: 'Alex,\n\nThank you for the time yesterday — the conversation with you and Priya was the best I\'ve had in this search. I\'m genuinely excited about Northwind.\n\nOne thing I want to understand before we go further: would the VP Eng own platform AND the data team, or just product engineering? That meaningfully changes how I\'d think about the first 90 days.\n\nHappy to discuss live.\n\nSam',
    agoMs: 2 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-8',
    thread: 'ceo-t-vpe',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Sam Lindqvist',
    toEmail: 'sam.lindqvist@gmail.com',
    subject: 'Re: Thanks for the conversation — and a question',
    snippet: 'Both — platform, product eng, and data roll up to you',
    body: 'Sam,\n\nThe feeling is mutual. To answer directly: the role owns all three — platform, product engineering, and data. That\'s ~28 people today, growing to ~40 with this raise.\n\nI want this to be the person who owns the whole technical org under me and Priya. If that scope excites you, I\'d like to move to references and an offer conversation this week.\n\nAlex',
    agoMs: 44 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'ceo-9',
    thread: 'ceo-t-vpe',
    fromName: 'Sam Lindqvist',
    fromEmail: 'sam.lindqvist@gmail.com',
    subject: 'Re: Thanks for the conversation — and a question',
    snippet: 'That scope is exactly what I want. Let\'s talk offer',
    body: 'That\'s exactly the scope I was hoping for. Count me in for the offer conversation.\n\nI can share three references today — two former direct reports and a CEO I reported to. When works for the comp discussion? I\'m flexible Thursday and Friday.\n\nSam',
    agoMs: 30 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },

  // ── THREAD: churn-risk customer escalation (ceo-t-churn) ──────────────────
  {
    id: 'ceo-10',
    thread: 'ceo-t-churn',
    fromName: 'Rashida Cole',
    fromEmail: 'rashida.cole@helixsystems.com',
    subject: 'Concerns ahead of our renewal',
    snippet: 'Three Sev-1 incidents this quarter, need to talk',
    body: 'Alex,\n\nWriting to you directly because I\'m worried. We\'ve had three Sev-1 incidents on Northwind this quarter, the latest taking our billing pipeline down for four hours on Tuesday. My CFO is asking why we\'re renewing a $480K contract on a platform that keeps failing.\n\nI still believe in the product, but I need to hear a credible reliability plan from you before our renewal call on the 18th. Can we get 30 minutes this week?\n\nRashida Cole\nCTO, Helix Systems',
    agoMs: 18 * HOUR,
    isRead: false,
    isStarred: true,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-11',
    thread: 'ceo-t-churn',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Rashida Cole',
    toEmail: 'rashida.cole@helixsystems.com',
    subject: 'Re: Concerns ahead of our renewal',
    snippet: 'You have my full attention — here is the plan',
    body: 'Rashida,\n\nYou have my full attention, and I\'m sorry. Three Sev-1s is unacceptable and I own that.\n\nHere\'s what\'s already in motion: a dedicated reliability pod on your account, root-cause writeups for all three incidents to you by Friday, and a 99.95% uptime SLA with credits going forward.\n\nI\'d like to bring our co-founder Priya to a 30-min call. Does Thursday 11am ET work? I\'ll come with specifics, not promises.\n\nAlex',
    agoMs: 12 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ── THREAD: press interview request (ceo-t-press) ─────────────────────────
  {
    id: 'ceo-12',
    thread: 'ceo-t-press',
    fromName: 'Jonah Pham',
    fromEmail: 'jonah@techledger.com',
    subject: 'Interview request — Northwind\'s Series B',
    snippet: 'Would love 20 minutes for a profile next week',
    body: 'Hi Alex,\n\nJonah Pham, senior reporter at TechLedger. I hear Northwind is closing a meaningful round, and I\'d love to write a profile on how you\'re building in this market.\n\nCould I grab 20 minutes next week? I\'m especially interested in your AI roadmap and how you\'re thinking about pricing. Happy to work around your schedule.\n\nBest,\nJonah',
    agoMs: 3 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-13',
    thread: 'ceo-t-press',
    fromName: 'Priya Nair',
    fromEmail: 'priya@northwind.io',
    subject: 'Re: Interview request — Northwind\'s Series B',
    snippet: 'Let\'s hold press until the round actually closes',
    body: 'Alex — forwarding my two cents since you looped me. I\'d push Jonah to the week after close. Doing a profile while the term sheet is still being papered is asking for a leak, and Marcus would not love seeing valuation numbers in print early.\n\nHappy to take the prep call off your plate once we say yes.\n\nPriya',
    agoMs: 2 * DAY + 6 * HOUR,
    isRead: false,
    folder: 'inbox'
  },

  // ── THREAD: payroll / finance approval (ceo-t-fin) ────────────────────────
  {
    id: 'ceo-14',
    thread: 'ceo-t-fin',
    fromName: 'Priya Nair',
    fromEmail: 'priya@northwind.io',
    subject: 'Approval needed: June payroll + 2 invoices',
    snippet: 'Need your sign-off by Thursday to make the run',
    body: 'Alex,\n\nThree items need your approval before Thursday\'s payroll run:\n\n1. June payroll — $612,400 (up $48K from new hires)\n2. AWS invoice — $74,200\n3. Outbound recruiting firm (Talentforge) — $35,000 milestone for the VP Eng search\n\nReply \"approved\" and I\'ll release them. The recruiting invoice is contingent on the Sam offer going out, so flag if you want me to hold it.\n\nPriya',
    agoMs: 22 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-15',
    thread: 'ceo-t-fin',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Priya Nair',
    toEmail: 'priya@northwind.io',
    subject: 'Re: Approval needed: June payroll + 2 invoices',
    snippet: 'Approved on payroll and AWS, hold Talentforge',
    body: 'Priya,\n\nApproved on payroll and AWS — release both.\n\nHold Talentforge for now. Sam\'s offer goes out this week but I don\'t want to pay the milestone until he signs. Release it the moment we have a countersignature.\n\nAlex',
    agoMs: 11 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ── THREAD: calendar / EA (ceo-t-cal) ─────────────────────────────────────
  {
    id: 'ceo-16',
    thread: 'ceo-t-cal',
    fromName: 'Grace Yoon',
    fromEmail: 'grace.yoon@northwind.io',
    subject: 'Your week — three conflicts to resolve',
    snippet: 'Board prep overlaps the Summit call, need a call',
    body: 'Hi Alex,\n\nLooking at next week, three conflicts I can\'t resolve without you:\n\n1. Tue 2pm — Summit (Marcus) overlaps your 1:1 with Priya. Move the 1:1?\n2. Thu 9am — board meeting runs into the Helix renewal call at 11am ET. Tight but doable.\n3. Fri — Jonah (TechLedger) wants time; I\'m holding until you decide.\n\nLet me know and I\'ll sort the rest.\n\nGrace',
    agoMs: 26 * HOUR,
    isRead: false,
    folder: 'inbox'
  },
  {
    id: 'ceo-17',
    thread: 'ceo-t-cal',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Grace Yoon',
    toEmail: 'grace.yoon@northwind.io',
    subject: 'Re: Your week — three conflicts to resolve',
    snippet: 'Move the Priya 1:1 to Wed, decline Jonah for now',
    body: 'Grace, thank you — quick answers:\n\n1. Move my Priya 1:1 to Wednesday morning.\n2. Leave Thursday as-is, I\'ll keep the board meeting tight.\n3. Decline Jonah politely — say I\'d love to talk in two weeks.\n\nAlso please block 90 minutes Wednesday afternoon for board-deck edits, no meetings.\n\nAlex',
    agoMs: 24 * HOUR,
    isRead: true,
    folder: 'sent'
  },

  // ── ACTION-NEEDED standalone ──────────────────────────────────────────────
  {
    id: 'ceo-18',
    thread: 'ceo-t-18',
    fromName: 'Talentforge Recruiting',
    fromEmail: 'lena@talentforge.co',
    subject: 'Two more VP Eng finalists — need your go/no-go',
    snippet: 'Should we keep these warm or close them out?',
    body: 'Hi Alex,\n\nWhile you finalize with Sam, I have two strong VP Eng finalists in the pipeline. Do you want me to keep them warm as backups, or close them out so we don\'t waste their time?\n\nNeed a decision by Wednesday — one has a competing offer with a Friday deadline.\n\nLena',
    agoMs: 16 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-19',
    thread: 'ceo-t-19',
    fromName: 'Devon Mraz',
    fromEmail: 'devon@northwind.io',
    subject: 'Need your decision: kill the on-prem SKU?',
    snippet: 'Eng cost is high, only 3 customers use it',
    body: 'Alex,\n\nThe on-prem SKU is eating ~15% of platform eng time and only three customers use it. Two are on month-to-month. I want to sunset it next quarter and redirect the team to the AI features.\n\nThis is your call given the customer relationships. Can you decide by Friday so I can plan the sprint?\n\nDevon (Head of Sales)',
    agoMs: 28 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-20',
    thread: 'ceo-t-20',
    fromName: 'Hadley Brooks',
    fromEmail: 'hadley@northwindlaw.com',
    subject: 'Signature required: updated IP assignment',
    snippet: 'DocuSign sent, needs signing before the close',
    body: 'Alex,\n\nAs part of due diligence, Summit\'s counsel flagged that two early contractors never signed IP assignment agreements. I\'ve papered both retroactively and we have their consent.\n\nI just sent you a DocuSign — your countersignature is needed before we can clear the diligence checklist. Please sign by end of day Thursday.\n\nHadley',
    agoMs: 9 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-21',
    thread: 'ceo-t-21',
    fromName: 'Devon Mraz',
    fromEmail: 'devon@northwind.io',
    subject: 'Forge deal — discount approval ($90K ACV)',
    snippet: 'They want 18% off for a 3-year prepay',
    body: 'Alex,\n\nForge is ready to sign a 3-year deal at $90K ACV but wants 18% off for prepaying year one. That\'s above my approval threshold.\n\nCFO of Forge is pushing to close before their fiscal year ends Friday. Can you approve the 18%? I think the prepay cash is worth it given the raise timing.\n\nDevon',
    agoMs: 7 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },

  // ── AWAITING-REPLY (persona sent, waiting) ────────────────────────────────
  {
    id: 'ceo-22',
    thread: 'ceo-t-22',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Theo Vance',
    toEmail: 'theo.vance@anchorcapital.com',
    subject: 'Following up — co-investment in the round',
    snippet: 'Circling back on the $4M allocation we discussed',
    body: 'Theo,\n\nFollowing up from our call two weeks ago. Summit is leading the round and we\'re holding $4M for strategic co-investors. You mentioned Anchor wanted in.\n\nWe\'re papering the term sheet this week, so I need to know by Wednesday whether to hold the allocation for you. Would love to have you on the cap table.\n\nAlex',
    agoMs: 2 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'ceo-23',
    thread: 'ceo-t-23',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Naomi Strand',
    toEmail: 'naomi.strand@northwind.io',
    subject: 'Q3 OKRs — where\'s the draft?',
    snippet: 'Still waiting on the marketing OKR draft',
    body: 'Naomi,\n\nI know things are busy with the launch, but I still don\'t have the Q3 marketing OKR draft. I want to align all the functional OKRs before the board meeting Thursday so I can show a coherent plan.\n\nCan you get me something — even rough — by Tuesday EOD?\n\nAlex',
    agoMs: 3 * DAY,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'ceo-24',
    thread: 'ceo-t-24',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Walt Greer',
    toEmail: 'walt@greerwealth.com',
    subject: 'Secondary sale — your thoughts?',
    snippet: 'Considering selling 5% in the round, want advice',
    body: 'Walt,\n\nSummit said they\'d allow a small founder secondary in this round — up to 5% of my common. After four years of ramen, the idea of de-risking some is appealing, but I don\'t want to send a bad signal to the board.\n\nWhat\'s your read? Worth a call this week before I respond to Marcus.\n\nAlex',
    agoMs: 4 * DAY,
    isRead: true,
    folder: 'sent'
  },

  // ── NEWSLETTERS / promotions (with unsubscribe) ───────────────────────────
  {
    id: 'ceo-25',
    thread: 'ceo-t-25',
    fromName: 'SaaS Forge Weekly',
    fromEmail: 'newsletter@saasforge.com',
    subject: 'The 2026 SaaS Benchmarks are out',
    snippet: 'Median NRR dropped to 108%, here\'s what it means',
    body: 'This week in SaaS Forge:\n\n• The 2026 benchmark report dropped — median NRR fell to 108% as expansion slows.\n• Why the best Series B companies are cutting CAC payback to under 12 months.\n• A deep dive on usage-based pricing from the Snowflake playbook.\n\nRead the full issue on the web.\n\n— The SaaS Forge team',
    agoMs: 1 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://saasforge.com/u/unsub?id=alx9921',
      oneClick: true
    }
  },
  {
    id: 'ceo-26',
    thread: 'ceo-t-26',
    fromName: 'Greylane Ventures',
    fromEmail: 'insights@greylane.vc',
    subject: 'Founder Letter: surviving the AI capex squeeze',
    snippet: 'How to think about burn when GPUs cost more than people',
    body: 'Hi founders,\n\nThis month\'s letter: why AI infrastructure costs are the new headcount line, and three ways Series B companies are keeping gross margins above 70%.\n\nWe also share a teardown of two recent up-rounds and what made them work.\n\nForward to a founder who needs it.\n\n— Greylane',
    agoMs: 2 * DAY + 8 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://greylane.vc/unsubscribe',
      mailto: 'unsubscribe@greylane.vc',
      mailtoSubject: 'unsubscribe',
      oneClick: false
    }
  },
  {
    id: 'ceo-27',
    thread: 'ceo-t-27',
    fromName: 'TechLedger Daily',
    fromEmail: 'digest@techledger.com',
    subject: 'Morning Ledger: another mega-round, and a layoff',
    snippet: 'Top tech stories for founders this morning',
    body: 'Your morning briefing:\n\n• A data infra startup raised $300M at a $4B valuation.\n• A late-stage HR platform cut 12% of staff after a growth stall.\n• Regulators signal new AI disclosure rules for enterprise vendors.\n\nFull stories on the web.',
    agoMs: 6 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES'],
    unsubscribe: {
      httpUrl: 'https://techledger.com/account/email',
      oneClick: true
    }
  },
  {
    id: 'ceo-28',
    thread: 'ceo-t-28',
    fromName: 'Pavilion Community',
    fromEmail: 'hello@joinpavilion.com',
    subject: 'CEO peer dinner in SF — 2 seats left',
    snippet: 'Series B founders only, Thursday the 19th',
    body: 'Alex,\n\nWe\'re hosting an intimate dinner for Series B+ CEOs in SF on the 19th. Eight founders, no agenda, just real talk about scaling past 50 people.\n\nTwo seats left. Want one?\n\n— The Pavilion team',
    agoMs: 3 * DAY + 5 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://joinpavilion.com/email/prefs',
      mailto: 'unsub@joinpavilion.com',
      oneClick: false
    }
  },
  {
    id: 'ceo-29',
    thread: 'ceo-t-29',
    fromName: 'Ramp',
    fromEmail: 'news@ramp.com',
    subject: 'Your team spent 8% less this month',
    snippet: 'Northwind spend report + 3 savings suggestions',
    body: 'Hi Alex,\n\nYour monthly spend snapshot for Northwind:\n\n• Total spend down 8% MoM.\n• Top category: cloud infrastructure ($74K).\n• 3 unused SaaS subscriptions detected — potential $1,800/mo savings.\n\nReview suggestions in the dashboard.\n\n— Ramp',
    agoMs: 4 * DAY + 3 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES'],
    unsubscribe: {
      httpUrl: 'https://ramp.com/settings/notifications',
      oneClick: true
    }
  },
  {
    id: 'ceo-30',
    thread: 'ceo-t-30',
    fromName: 'Founders Brief',
    fromEmail: 'editor@foundersbrief.io',
    subject: 'The 5 metrics every board wants to see',
    snippet: 'And the one founders always forget',
    body: 'This week: the five metrics every board obsesses over (and the one — net dollar retention by cohort — founders forget to show).\n\nPlus, a template board deck you can copy.\n\nRead online.\n\n— Founders Brief',
    agoMs: 5 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://foundersbrief.io/unsubscribe?u=alex',
      mailto: 'leave@foundersbrief.io',
      mailtoSubject: 'remove me',
      oneClick: false
    }
  },

  // ── RECEIPTS / transactional ──────────────────────────────────────────────
  {
    id: 'ceo-31',
    thread: 'ceo-t-31',
    fromName: 'Brex',
    fromEmail: 'receipts@brex.com',
    subject: 'Payment received: $74,200.00 to AWS',
    snippet: 'Your AWS payment cleared successfully',
    body: 'Hi Alex,\n\nThis confirms a payment from your Northwind account:\n\nAmount: $74,200.00\nTo: Amazon Web Services\nDate: June 6, 2026\nCard ending: 4417\n\nNo action needed. View the receipt in your dashboard.\n\n— Brex',
    agoMs: 1 * DAY + 1 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-32',
    thread: 'ceo-t-32',
    fromName: 'United Airlines',
    fromEmail: 'confirmations@united.com',
    subject: 'Your trip confirmation — SFO to JFK',
    snippet: 'Confirmation NW7K2P, departs June 17 8:05am',
    body: 'Dear Alex Rivera,\n\nYour flight is confirmed.\n\nConfirmation: NW7K2P\nSFO → JFK, June 17, 8:05am, seat 2A\nReturn JFK → SFO, June 19, 6:40pm\n\nThank you for flying United. Check in opens 24 hours before departure.',
    agoMs: 2 * DAY + 10 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-33',
    thread: 'ceo-t-33',
    fromName: 'DocuSign',
    fromEmail: 'dse@docusign.net',
    subject: 'Completed: IP Assignment — Northwind',
    snippet: 'All parties have signed the document',
    body: 'Your document is complete.\n\n\"IP Assignment — Northwind (Contractors)\" has been signed by all parties. A copy is attached for your records.\n\nManage documents in your DocuSign account.',
    agoMs: 4 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-34',
    thread: 'ceo-t-34',
    fromName: 'Okta',
    fromEmail: 'noreply@okta.com',
    subject: 'Password reset requested',
    snippet: 'If this wasn\'t you, secure your account now',
    body: 'Hi Alex,\n\nWe received a request to reset the password for your Northwind Okta account.\n\nIf this was you, use the link below within 30 minutes. If it wasn\'t, please contact IT and secure your account immediately.\n\n— Okta Security',
    agoMs: 13 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-35',
    thread: 'ceo-t-35',
    fromName: 'Stripe',
    fromEmail: 'receipts@stripe.com',
    subject: 'Invoice paid — Helix Systems $40,000',
    snippet: 'Helix Systems quarterly invoice settled',
    body: 'A payment was successfully processed on your Northwind Stripe account.\n\nCustomer: Helix Systems\nInvoice: INV-2291\nAmount: $40,000.00\nStatus: Paid\n\nView the invoice in your dashboard.',
    agoMs: 5 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },

  // ── MEETING / calendar invites ────────────────────────────────────────────
  {
    id: 'ceo-36',
    thread: 'ceo-t-36',
    fromName: 'Grace Yoon',
    fromEmail: 'grace.yoon@northwind.io',
    subject: 'Invitation: Q2 Board Meeting @ Thu 9:00am',
    snippet: 'Northwind Q2 board meeting, agenda attached',
    body: 'You\'re invited.\n\nQ2 Board Meeting\nThursday 9:00–10:30am PT\nVideo + boardroom (12th floor)\n\nAgenda: CEO update, financials, fundraising status, hiring, customer health. Pre-read deck circulates Wednesday.\n\nPlease accept.',
    agoMs: 2 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-37',
    thread: 'ceo-t-37',
    fromName: 'Marcus Bell',
    fromEmail: 'marcus.bell@summitgrowth.com',
    subject: 'Invitation: Term sheet walk-through @ Tue 2:00pm',
    snippet: 'Summit + Northwind, 30 minutes',
    body: 'Invitation: Term sheet walk-through\nTuesday 2:00–2:30pm PT\nZoom link in the event.\n\nAttendees: Alex Rivera, Priya Nair, Marcus Bell, Summit counsel.\n\nAgenda: option pool, secondary, and timeline to signature. See you then.',
    agoMs: 19 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-38',
    thread: 'ceo-t-38',
    fromName: 'Rashida Cole',
    fromEmail: 'rashida.cole@helixsystems.com',
    subject: 'Invitation: Helix reliability review @ Thu 11:00am ET',
    snippet: 'Renewal + reliability plan discussion',
    body: 'Invitation: Helix ↔ Northwind reliability review\nThursday 11:00–11:30am ET\nGoogle Meet.\n\nAttendees: Rashida Cole, Helix VP Eng, Alex Rivera, Priya Nair.\n\nAgenda: incident postmortems, SLA, renewal terms. Please bring the RCA writeups.',
    agoMs: 10 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },

  // ── SOCIAL / casual personal ──────────────────────────────────────────────
  {
    id: 'ceo-39',
    thread: 'ceo-t-39',
    fromName: 'Mara Rivera',
    fromEmail: 'mara.r88@gmail.com',
    subject: 'Dinner Sunday? Mom\'s asking',
    snippet: 'You\'ve dodged three Sundays in a row',
    body: 'Hey stranger,\n\nMom wants to know if you\'re coming Sunday. You\'ve bailed three weeks running and she\'s started saying \"if Alex can find time.\" You know how she gets.\n\nCome eat. I\'ll make the short ribs. Bring nothing but yourself and leave the laptop.\n\n— Mara',
    agoMs: 1 * DAY + 9 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['CATEGORY_SOCIAL']
  },
  {
    id: 'ceo-40',
    thread: 'ceo-t-40',
    fromName: 'Chris Okonkwo',
    fromEmail: 'chris.okonkwo@gmail.com',
    subject: 'Saw the rumor — congrats man',
    snippet: 'Heard Northwind is raising, drinks soon?',
    body: 'Alex!\n\nHeard through the grapevine you\'re closing a fat round. Knew you\'d pull it off back when this was a Google Doc and a dream.\n\nLet\'s grab a drink before you become unreachable. Free any evening next week?\n\n— Chris',
    agoMs: 2 * DAY + 14 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_SOCIAL']
  },
  {
    id: 'ceo-41',
    thread: 'ceo-t-41',
    fromName: 'LinkedIn',
    fromEmail: 'notifications@linkedin.com',
    subject: 'You appeared in 47 searches this week',
    snippet: 'Recruiters and investors are looking you up',
    body: 'Hi Alex,\n\nYour profile appeared in 47 searches this week, up 60%. Viewers work at venture firms, enterprise software companies, and tech media.\n\nSee who\'s viewing your profile.\n\n— LinkedIn',
    agoMs: 3 * DAY + 7 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_SOCIAL'],
    unsubscribe: {
      httpUrl: 'https://www.linkedin.com/psettings/email',
      oneClick: true
    }
  },

  // ── FYI / informational ───────────────────────────────────────────────────
  {
    id: 'ceo-42',
    thread: 'ceo-t-42',
    fromName: 'Priya Nair',
    fromEmail: 'priya@northwind.io',
    subject: 'FYI — runway model updated, slide 12 ready',
    snippet: 'New model shows 22 months post-raise',
    body: 'Alex,\n\nUpdated the runway model with the 6 new heads and the raise. Headline: 22 months of runway post-close at current burn, 18 if we accelerate hiring per plan.\n\nSlide 12 is in the shared deck, ready for you to drop into the board version. No action needed, just heads-up.\n\nPriya',
    agoMs: 8 * HOUR,
    isRead: false,
    folder: 'inbox'
  },
  {
    id: 'ceo-43',
    thread: 'ceo-t-43',
    fromName: 'Northwind Status',
    fromEmail: 'status@northwind.io',
    subject: 'Resolved: billing pipeline degradation',
    snippet: 'Tuesday\'s incident is fully resolved',
    body: 'Incident update:\n\nThe billing pipeline degradation affecting some enterprise customers Tuesday is fully resolved. Root cause: a queue backpressure bug under peak load.\n\nDuration: 4h 12m. A full postmortem will be published Friday. We apologize for the disruption.',
    agoMs: 1 * DAY + 18 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },
  {
    id: 'ceo-44',
    thread: 'ceo-t-44',
    fromName: 'Devon Mraz',
    fromEmail: 'devon@northwind.io',
    subject: 'FYI — May closed at $1.42M new ARR',
    snippet: 'Beat the plan by 9%, pipeline strong',
    body: 'Quick numbers for the board prep:\n\n• May new ARR: $1.42M (9% above plan)\n• Pipeline coverage for Q3: 3.4x\n• Two enterprise logos in late-stage (Forge, Atlas)\n\nNothing needed from you, but useful for slide 7. Detailed breakdown in the sales dashboard.\n\nDevon',
    agoMs: 2 * DAY + 1 * HOUR,
    isRead: true,
    folder: 'inbox'
  },
  {
    id: 'ceo-45',
    thread: 'ceo-t-45',
    fromName: 'Grace Yoon',
    fromEmail: 'grace.yoon@northwind.io',
    subject: 'FYI — Jonah declined politely, will revisit',
    snippet: 'Pushed the TechLedger interview two weeks out',
    body: 'Done as you asked — told Jonah you\'d love to talk in two weeks and to circle back after the 22nd. He was gracious about it and said he\'ll hold the slot.\n\nI\'ll remind you when it\'s time. No action needed.\n\nGrace',
    agoMs: 23 * HOUR,
    isRead: true,
    folder: 'inbox'
  },
  {
    id: 'ceo-46',
    thread: 'ceo-t-46',
    fromName: 'Carta',
    fromEmail: 'noreply@carta.com',
    subject: 'Your cap table was updated',
    snippet: 'New 409A valuation request is pending',
    body: 'Hi Alex,\n\nA few updates to your Northwind cap table:\n\n• A new 409A valuation request is pending review.\n• Two contractor option grants were recorded.\n\nNo action needed unless you want to review the 409A inputs. View details in Carta.',
    agoMs: 3 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_UPDATES']
  },

  // ── ARCHIVE ───────────────────────────────────────────────────────────────
  {
    id: 'ceo-47',
    thread: 'ceo-t-47',
    fromName: 'Priya Nair',
    fromEmail: 'priya@northwind.io',
    subject: 'Offsite recap + action items',
    snippet: 'Notes from the leadership offsite last month',
    body: 'Team,\n\nRecap from the leadership offsite:\n\n• Agreed on the three company bets for H2.\n• Owners assigned for each (notes attached).\n• Next checkpoint at the August all-hands.\n\nArchiving this thread, just keeping it findable. Thanks for a great two days.\n\nPriya',
    agoMs: 9 * DAY,
    isRead: true,
    folder: 'archive'
  },
  {
    id: 'ceo-48',
    thread: 'ceo-t-48',
    fromName: 'Walt Greer',
    fromEmail: 'walt@greerwealth.com',
    subject: 'Q1 portfolio review — recap',
    snippet: 'Summary of our quarterly call, no action',
    body: 'Alex,\n\nRecap from our Q1 review: portfolio is tracking to plan, we rebalanced slightly toward short-duration treasuries given rate uncertainty.\n\nNothing for you to do. Filing this for the record — we\'ll talk again after the round closes about the secondary you raised.\n\nWalt',
    agoMs: 11 * DAY,
    isRead: true,
    folder: 'archive'
  },

  // ── SPAM ──────────────────────────────────────────────────────────────────
  {
    id: 'ceo-49',
    thread: 'ceo-t-49',
    fromName: 'Growth Hacking Secrets',
    fromEmail: 'deals@growthhqx.biz',
    subject: 'CEOs HATE this one weird funding trick!!!',
    snippet: 'Unlock $5M in 48 hours guaranteed no collateral',
    body: 'Dear Founder,\n\nUnlock up to $5,000,000 in funding in just 48 HOURS — NO collateral, NO dilution, NO credit check!!!\n\nOur SECRET investor network is standing by. Reply now or LOSE this exclusive offer forever.\n\nACT FAST. Spots filling.',
    agoMs: 2 * DAY + 12 * HOUR,
    isRead: false,
    folder: 'spam',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://growthhqx.biz/stop',
      oneClick: false
    }
  },
  {
    id: 'ceo-50',
    thread: 'ceo-t-50',
    fromName: 'IT Helpdesk',
    fromEmail: 'support@northw1nd-it.com',
    subject: 'URGENT: Your mailbox will be deactivated',
    snippet: 'Verify your password now to avoid suspension',
    body: 'ATTENTION ALEX RIVERA,\n\nYour Northwind mailbox has EXCEEDED its storage quota and will be DEACTIVATED within 24 hours.\n\nClick here and re-enter your password immediately to verify your account and avoid permanent suspension.\n\nIT Helpdesk Team',
    agoMs: 1 * DAY + 6 * HOUR,
    isRead: false,
    folder: 'spam'
  },

  // ── EXTRA action-needed / threads to round out ────────────────────────────
  {
    id: 'ceo-51',
    thread: 'ceo-t-vpe',
    fromName: 'Alex Rivera',
    fromEmail: 'alex.rivera@northwind.io',
    toName: 'Sam Lindqvist',
    toEmail: 'sam.lindqvist@gmail.com',
    subject: 'Re: Thanks for the conversation — and a question',
    snippet: 'Friday 3pm for comp, send the references over',
    body: 'Perfect — let\'s do the comp conversation Friday at 3pm PT. I\'ll bring a real number, not a range.\n\nGo ahead and send the three references; we\'ll start them in parallel so nothing slows us down.\n\nExcited to get you on the team, Sam.\n\nAlex',
    agoMs: 28 * HOUR,
    isRead: true,
    folder: 'sent'
  },
  {
    id: 'ceo-52',
    thread: 'ceo-t-52',
    fromName: 'Atlas Robotics Procurement',
    fromEmail: 'procurement@atlasrobotics.com',
    subject: 'Security questionnaire — needed before we sign',
    snippet: 'Need SOC 2 + completed questionnaire by Monday',
    body: 'Hello Alex,\n\nWe\'re close to signing with Northwind, pending vendor security review. We need:\n\n• Your current SOC 2 Type II report\n• The attached 60-question security questionnaire completed\n\nOur procurement gate closes Monday. Can your team turn this around? Happy to connect our security leads directly.\n\nAtlas Procurement',
    agoMs: 15 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['IMPORTANT']
  },
  {
    id: 'ceo-53',
    thread: 'ceo-t-53',
    fromName: 'Dana Okafor',
    fromEmail: 'dana@meridianvc.com',
    subject: 'Intro to a CFO candidate?',
    snippet: 'You\'ll need a CFO post-raise, I have someone',
    body: 'Alex,\n\nUnsolicited but timely: once this round closes, you\'ll want a real finance leader, not just Priya stretching. I know a fractional-to-full CFO who took two of my portfolio companies through Series C.\n\nWant the intro? No pressure, but she\'s in demand. Let me know by next week if you\'re interested.\n\nDana',
    agoMs: 2 * DAY + 20 * HOUR,
    isRead: true,
    folder: 'inbox'
  },
  {
    id: 'ceo-54',
    thread: 'ceo-t-54',
    fromName: 'a16z Enterprise',
    fromEmail: 'enterprise@a16z.com',
    subject: 'The State of Enterprise AI — 2026 report',
    snippet: 'What 200 CIOs told us about AI buying',
    body: 'Founders,\n\nOur annual State of Enterprise AI report is live. We surveyed 200 CIOs on budgets, buying criteria, and where they\'re cutting.\n\nKey finding: 68% are consolidating vendors, favoring platforms over point solutions.\n\nDownload the full report.\n\n— a16z Enterprise',
    agoMs: 4 * DAY + 6 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['CATEGORY_PROMOTIONS'],
    unsubscribe: {
      httpUrl: 'https://a16z.com/email-preferences',
      mailto: 'unsubscribe@a16z.com',
      oneClick: false
    }
  },
  {
    id: 'ceo-55',
    thread: 'ceo-t-55',
    fromName: 'Grace Yoon',
    fromEmail: 'grace.yoon@northwind.io',
    subject: 'Need your headshot + bio for the conference',
    snippet: 'SaaScale wants your speaker materials by Wed',
    body: 'Hi Alex,\n\nSaaScale (you\'re keynoting in July) needs your speaker materials by Wednesday:\n\n• Hi-res headshot\n• 100-word bio\n• Talk title + 2-sentence abstract\n\nI have last year\'s versions but want your okay to reuse or update. Can you reply with the talk title at least? I\'ll handle the rest.\n\nGrace',
    agoMs: 17 * HOUR,
    isRead: false,
    folder: 'inbox'
  }
]
