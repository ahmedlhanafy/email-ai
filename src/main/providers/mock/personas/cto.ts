import type { Persona, SeedSpec } from './types'

const HOUR = 3600_000
const DAY = 24 * HOUR

export const persona: Persona = {
  id: 'cto',
  label: 'CTO / Eng Leader',
  blurb: 'Architecture decisions, incidents and on-call, vendor contracts, security alerts, team 1:1s.',
  family: 'microsoft',
  profile: {
    email: 'jordan.park@helixlabs.com',
    displayName: 'Jordan Park',
    aliases: ['jordan.park@helixlabs.com']
  },
  signature: 'Jordan Park\nCTO, Helix Labs'
}

export const messages: SeedSpec[] = [
  // ── Thread: production incident + postmortem (INC-2291) ──────────────
  {
    id: 'cto-1',
    thread: 'cto-t-inc',
    fromName: 'Priya Nair',
    fromEmail: 'priya.nair@helixlabs.com',
    subject: 'INC-2291: checkout API 5xx spike — PagerDuty firing',
    snippet: 'Error rate on checkout-api jumped to 38% at 02:14',
    body: 'Jordan — paging you in. checkout-api 5xx hit 38% at 02:14 UTC. Looks correlated with the Postgres failover in us-east-1.\n\nWe failed over to the read replica and errors are dropping, currently ~4%. Connection pool was exhausted; PgBouncer maxed at 200.\n\nI’m drafting the timeline now. Will need your call on whether we declare SEV-1 publicly to the status page.',
    agoMs: 6 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['Engineering', 'Security']
  },
  {
    id: 'cto-2',
    thread: 'cto-t-inc',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Priya Nair',
    toEmail: 'priya.nair@helixlabs.com',
    subject: 'RE: INC-2291: checkout API 5xx spike — PagerDuty firing',
    snippet: 'Declare SEV-1 and post to the status page now',
    body: 'Declare SEV-1 and post to the status page now — customers are seeing failed checkouts, we owe them transparency.\n\nBump PgBouncer max to 400 as a stopgap and keep us on the replica until the primary is verified healthy. Loop in Marcus for the RCA.\n\nI’ll join the bridge in 5.',
    agoMs: 5.6 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },
  {
    id: 'cto-3',
    thread: 'cto-t-inc',
    fromName: 'Marcus Webb',
    fromEmail: 'marcus.webb@helixlabs.com',
    subject: 'RE: INC-2291: checkout API 5xx spike — PagerDuty firing',
    snippet: 'Root cause: a runaway analytics query held connections',
    body: 'RCA draft attached in Confluence. Root cause: a backfill job in the analytics service opened 180 long-lived connections without a statement timeout, starving the checkout pool.\n\nMitigation shipped: statement_timeout=15s on the analytics role, plus a separate PgBouncer pool. Recovery confirmed at 03:41.\n\nPostmortem review meeting Thursday 10:00. Action items need an owner — can you assign before then?',
    agoMs: 4 * HOUR,
    isRead: false,
    labels: ['Engineering']
  },

  // ── Thread: architecture RFC debate (event sourcing) ─────────────────
  {
    id: 'cto-4',
    thread: 'cto-t-rfc',
    fromName: 'Sofia Reyes',
    fromEmail: 'sofia.reyes@helixlabs.com',
    subject: 'RFC-0042: move billing to event-sourced ledger',
    snippet: 'Proposing we rebuild billing on an append-only ledger',
    body: 'Jordan — RFC-0042 is up for review. Proposal: replace the mutable billing tables with an append-only event-sourced ledger (Kafka + a projection store) to fix the reconciliation drift we keep seeing.\n\nUpside: full audit trail, easier disputes. Downside: ~6 weeks of migration and a new operational surface.\n\nWould love your decision by Friday so we can slot it into next quarter.',
    agoMs: 2 * DAY,
    isRead: true,
    isStarred: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-5',
    thread: 'cto-t-rfc',
    fromName: 'Daniel Cho',
    fromEmail: 'daniel.cho@helixlabs.com',
    subject: 'RE: RFC-0042: move billing to event-sourced ledger',
    snippet: 'Pushing back — event sourcing is overkill here',
    body: 'I’m -1 as written. Event sourcing solves audit but introduces eventual-consistency bugs in invoicing that we’re not staffed to babysit.\n\nCounter-proposal: keep the relational model, add an immutable ledger_events table written in the same transaction. 90% of the benefit, 20% of the risk.\n\nHappy to write it up if you want both options in front of you.',
    agoMs: 1.7 * DAY,
    isRead: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-6',
    thread: 'cto-t-rfc',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Sofia Reyes',
    toEmail: 'sofia.reyes@helixlabs.com',
    subject: 'RE: RFC-0042: move billing to event-sourced ledger',
    snippet: 'Let’s prototype Daniel’s in-transaction ledger first',
    body: 'Good debate. I’m leaning toward Daniel’s in-transaction ledger_events approach as a first step — it derisks reconciliation without a Kafka dependency we’d have to operate.\n\nSofia, can you spike both for one billing flow and bring numbers (latency, failure modes) to the architecture review next Tuesday? I’ll make the final call there.',
    agoMs: 1.4 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },

  // ── Thread: cloud cost spike ─────────────────────────────────────────
  {
    id: 'cto-7',
    thread: 'cto-t-cost',
    fromName: 'Elena Vasquez',
    fromEmail: 'elena.vasquez@amazon.com',
    subject: 'Helix Labs — June AWS spend pacing 31% over plan',
    snippet: 'Your account is trending to $214k this month',
    body: 'Hi Jordan, flagging proactively: your June usage is pacing to ~$214k vs the $163k budget. The jump is concentrated in NAT Gateway data processing and inter-AZ transfer in us-east-1.\n\nI’d suggest a VPC endpoint review and possibly a Savings Plan refresh — you have $48k/yr of On-Demand that could move to Compute SP.\n\nWant me to set up 30 min with a solutions architect?',
    agoMs: 3 * DAY,
    isRead: true,
    labels: ['Vendors', 'Finance']
  },
  {
    id: 'cto-8',
    thread: 'cto-t-cost',
    fromName: 'Daniel Cho',
    fromEmail: 'daniel.cho@helixlabs.com',
    subject: 'RE: Helix Labs — June AWS spend pacing 31% over plan',
    snippet: 'Found it — staging is cross-AZ chatty after the mesh rollout',
    body: 'I dug in. The cross-AZ spike is staging: after the service-mesh rollout, every sidecar call hairpins through a different AZ. ~$1.1k/day of avoidable transfer.\n\nFix is topology-aware routing — one-line Istio config. Can ship today with your ok.\n\nThe NAT cost is real prod traffic; VPC endpoints for S3/ECR would cut it ~40%.',
    agoMs: 2.6 * DAY,
    isRead: false,
    labels: ['Engineering', 'Finance']
  },

  // ── Thread: Datadog renewal negotiation ──────────────────────────────
  {
    id: 'cto-9',
    thread: 'cto-t-ddog',
    fromName: 'Tom Becker',
    fromEmail: 'tom.becker@datadoghq.com',
    subject: 'Datadog renewal — quote for FY27 (action by Jun 20)',
    snippet: 'Renewal quote attached; current term ends Jun 30',
    body: 'Jordan, ahead of your Jun 30 renewal: the FY27 quote comes to $312k, a 19% uplift driven by host growth and the new APM seats.\n\nIf you commit to a 2-year term we can hold the increase to 7% and throw in Database Monitoring at no charge.\n\nI’d need a signal by Jun 20 to lock pricing. Can we grab 20 minutes this week?',
    agoMs: 2.2 * DAY,
    isRead: false,
    isStarred: true,
    labels: ['Vendors', 'Finance']
  },
  {
    id: 'cto-10',
    thread: 'cto-t-ddog',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Tom Becker',
    toEmail: 'tom.becker@datadoghq.com',
    subject: 'RE: Datadog renewal — quote for FY27 (action by Jun 20)',
    snippet: '19% is a non-starter; here’s what works for us',
    body: 'Tom — a 19% uplift is a non-starter given our flat headcount plan. The 2-year at 7% is closer.\n\nTo get there I need: DBM included as you mentioned, log retention bumped to 30 days, and the APM seat count capped at 80. Do that and I’ll sign before Jun 20.\n\nSend a revised quote and I’ll route it to Legal.',
    agoMs: 2 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Vendors']
  },

  // ── Thread: security vuln disclosure ─────────────────────────────────
  {
    id: 'cto-11',
    thread: 'cto-t-vuln',
    fromName: 'Aisha Khan',
    fromEmail: 'aisha.khan@helixlabs.com',
    subject: '[CONFIDENTIAL] External researcher reported IDOR in /v2/exports',
    snippet: 'Disclosed via security@; auth bypass on exports',
    body: 'Jordan — a researcher (HackerOne handle "nullbyte") reported an IDOR on GET /v2/exports/{id}. Sequential ids, no tenant check — they pulled another org’s export in their PoC. Validated, it’s real.\n\nSeverity: High (CVSS 7.7). No evidence of prior exploitation in logs going back 90 days.\n\nI’d like your sign-off to ship the tenant-scope fix tonight and to authorize a $2,500 bounty. Decision needed today.',
    agoMs: 9 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['Security', 'Engineering']
  },
  {
    id: 'cto-12',
    thread: 'cto-t-vuln',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Aisha Khan',
    toEmail: 'aisha.khan@helixlabs.com',
    subject: 'RE: [CONFIDENTIAL] External researcher reported IDOR in /v2/exports',
    snippet: 'Approved — ship tonight, pay the bounty',
    body: 'Approved on both: ship the tenant-scope fix tonight with an expedited review, and pay the $2,500 bounty.\n\nPull the full access log for that endpoint over the last 90 days so we can be certain no real tenant data leaked — if it did, we have a 72-hour notification clock.\n\nDraft a coordinated-disclosure note for the researcher. Thank them; they did this right.',
    agoMs: 8.5 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Security']
  },

  // ── Thread: hiring / offer for staff engineer ────────────────────────
  {
    id: 'cto-13',
    thread: 'cto-t-hire',
    fromName: 'Rachel Donovan',
    fromEmail: 'rachel.donovan@helixlabs.com',
    subject: 'Offer approval needed: Naomi Adeyemi (Staff SWE, Platform)',
    snippet: 'Loop scored 3.4/4; comp is above band — need your ok',
    body: 'Jordan — Naomi cleared the loop with a 3.4/4, strong on distributed systems. The committee wants to extend.\n\nThe ask: her current comp puts the offer at $268k base, ~8% over the top of the Staff band. Recruiting recommends approving the exception to stay competitive with her counter from Stripe.\n\nNeed your written approval to send the offer by Wednesday or we risk losing her.',
    agoMs: 1.2 * DAY,
    isRead: false,
    isStarred: true,
    labels: ['HR', 'Engineering']
  },
  {
    id: 'cto-14',
    thread: 'cto-t-hire',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Rachel Donovan',
    toEmail: 'rachel.donovan@helixlabs.com',
    subject: 'RE: Offer approval needed: Naomi Adeyemi (Staff SWE, Platform)',
    snippet: 'Approved at $268k with a note on leveling',
    body: 'Approved — extend at $268k base. She’s clearly Staff-caliber and the platform team needs the depth.\n\nOne note: document the band exception so we’re consistent at calibration. Let’s also revisit the Staff band itself this cycle; we’re bumping into it too often.\n\nLet me know once she accepts.',
    agoMs: 1 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['HR']
  },

  // ── Thread: 1:1 agenda with VP Eng ───────────────────────────────────
  {
    id: 'cto-15',
    thread: 'cto-t-1on1',
    fromName: 'Sofia Reyes',
    fromEmail: 'sofia.reyes@helixlabs.com',
    subject: 'Agenda for our 1:1 tomorrow',
    snippet: 'A few things I want to cover — roadmap, headcount, morale',
    body: 'For tomorrow, three things from me:\n\n1) Q3 roadmap — the mesh migration is eating into the search-relevance work; I want to renegotiate scope.\n2) Headcount — platform is at 11 with two open reqs; can we prioritize backfilling on-call coverage?\n3) Morale — the incident load is wearing the SRE team thin. I have ideas.\n\nAnything you want to add?',
    agoMs: 1.1 * DAY,
    isRead: false,
    labels: ['Engineering', 'HR']
  },
  {
    id: 'cto-16',
    thread: 'cto-t-1on1',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Sofia Reyes',
    toEmail: 'sofia.reyes@helixlabs.com',
    subject: 'RE: Agenda for our 1:1 tomorrow',
    snippet: 'Adding the RFC-0042 decision and on-call comp',
    body: 'Good list. Adding two:\n\n4) RFC-0042 — I want to land the billing-ledger direction with you before the architecture review.\n5) On-call — I’m considering a paid on-call stipend to address the morale point directly. Want your read.\n\nLet’s protect the full 45 min, no rushing.',
    agoMs: 1 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },

  // ── Thread: Legal DPA/MSA ────────────────────────────────────────────
  {
    id: 'cto-17',
    thread: 'cto-t-legal',
    fromName: 'Gregory Hahn',
    fromEmail: 'gregory.hahn@helixlabs.com',
    subject: 'Snowflake DPA — your sign-off on the sub-processor list',
    snippet: 'Need engineering confirmation before we counter-sign',
    body: 'Jordan — Legal is ready to counter-sign the Snowflake MSA + DPA, but I need engineering to confirm two things:\n\n1) The DPA Annex II sub-processor list matches what we actually use (I see AWS us-east-1 + Azure; flag if there’s anything else touching customer data).\n2) That 30-day breach-notification SLA is operationally feasible for your team.\n\nReply confirming and I’ll execute Friday.',
    agoMs: 4 * DAY,
    isRead: true,
    labels: ['Legal', 'Vendors']
  },
  {
    id: 'cto-18',
    thread: 'cto-t-legal',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Gregory Hahn',
    toEmail: 'gregory.hahn@helixlabs.com',
    subject: 'RE: Snowflake DPA — your sign-off on the sub-processor list',
    snippet: 'Confirmed with one addition — Fivetran',
    body: 'Confirmed on both, with one correction: add Fivetran to the sub-processor list — it pipes a customer-data subset into Snowflake. Everything else (AWS us-east-1, Azure) is accurate.\n\n30-day breach notification is feasible; our detection SLAs are tighter than that.\n\nGood to execute once Fivetran is in Annex II.',
    agoMs: 3.7 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Legal']
  },

  // ── Action-needed singletons ─────────────────────────────────────────
  {
    id: 'cto-19',
    thread: 'cto-t-board',
    fromName: 'Lena Whitfield',
    fromEmail: 'lena.whitfield@helixlabs.com',
    subject: 'Need your tech section for the board deck by Thursday',
    snippet: 'Slides 14–17 are yours; board call is Friday 9am',
    body: 'Jordan — the board call is Friday 9am. I need your technology section (slides 14–17) by Thursday EOD.\n\nPlease cover: reliability trend post-incident, the AI roadmap, and a one-liner on the security posture. Keep it to outcomes, not internals — this board glazes over at architecture diagrams.\n\nShout if you want to dry-run it with me Wednesday.',
    agoMs: 10 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-20',
    thread: 'cto-t-soc2',
    fromName: 'Aisha Khan',
    fromEmail: 'aisha.khan@helixlabs.com',
    subject: 'SOC 2 evidence — 3 controls still need owners',
    snippet: 'Auditor wants change-management and access-review evidence',
    body: 'The SOC 2 Type II auditor flagged three controls without recent evidence: CM-3 (change approval), AC-2 (quarterly access reviews), and BC-1 (DR test).\n\nWe need to produce artifacts by next Wednesday or it pushes the report date. Can you assign owners on your side? I can do the access review if you give me read on the IdP.',
    agoMs: 22 * HOUR,
    isRead: false,
    labels: ['Security', 'Legal']
  },
  {
    id: 'cto-21',
    thread: 'cto-t-capacity',
    fromName: 'Priya Nair',
    fromEmail: 'priya.nair@helixlabs.com',
    subject: 'Approve the us-west-2 DR region build-out?',
    snippet: 'Quote is $18k/mo standby; need go/no-go',
    body: 'Following the incident, I want to stand up a warm DR in us-west-2 so a regional failure doesn’t take us fully dark. Standby cost is ~$18k/mo.\n\nThis is a real spend bump but our RTO is currently "best effort," which I don’t love to tell customers. Need a go/no-go from you before I cut the Terraform PR.',
    agoMs: 20 * HOUR,
    isRead: false,
    labels: ['Engineering', 'Finance']
  },
  {
    id: 'cto-22',
    thread: 'cto-t-ceo',
    fromName: 'Victor Lin',
    fromEmail: 'victor.lin@helixlabs.com',
    subject: 'Quick — can we promise the AI feature to Acme by Q3?',
    snippet: 'Sales wants to commit the smart-routing feature in the Acme deal',
    body: 'Jordan — Acme is a $1.2M ACV and they want our smart-routing feature contractually committed for Q3. Sales is pushing.\n\nBefore I say yes on the call tomorrow: is Q3 realistic, or am I writing a check engineering can’t cash? Give me a straight read — a soft "maybe" here costs us either way.',
    agoMs: 14 * HOUR,
    isRead: false,
    isStarred: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-23',
    thread: 'cto-t-pen',
    fromName: 'Owen Fletcher',
    fromEmail: 'owen.fletcher@redteamsec.io',
    subject: 'Pentest scope sign-off needed before Monday',
    snippet: 'Confirm in-scope domains and the rules of engagement',
    body: 'Hi Jordan, we’re scheduled to start the annual pentest Monday. I need your sign-off on the rules of engagement and the in-scope asset list (attached: 6 domains, 2 mobile apps, the partner API).\n\nFlagging: you’ve excluded the billing subsystem — confirm that’s intentional. Without your reply we can’t legally begin testing.',
    agoMs: 1.3 * DAY,
    isRead: false,
    labels: ['Security', 'Vendors']
  },

  // ── Awaiting-reply situations (persona sent, waiting) ────────────────
  {
    id: 'cto-24',
    thread: 'cto-t-snow',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Hannah Brooks',
    toEmail: 'hannah.brooks@snowflake.com',
    subject: 'Snowflake — can we get a fixed-rate compute commit?',
    snippet: 'Our credit burn is too spiky to budget; proposing a commit',
    body: 'Hannah — our Snowflake credit consumption is swinging ±40% month to month, which makes budgeting painful.\n\nCan you put together a capacity-pricing option with a fixed annual commit and overage rates? I’d trade a small premium for predictability.\n\nLooking to decide alongside the MSA Legal is finalizing this week.',
    agoMs: 2.4 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Vendors', 'Finance']
  },
  {
    id: 'cto-25',
    thread: 'cto-t-grafana',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Marcus Webb',
    toEmail: 'marcus.webb@helixlabs.com',
    subject: 'Where did we land on the SLO dashboard?',
    snippet: 'Still waiting on the checkout SLO burn-rate alerts',
    body: 'Marcus — following up: did the checkout-api SLO dashboard and burn-rate alerts land? After INC-2291 I want multi-window burn alerting on every tier-1 service before the board call.\n\nIf you’re blocked on something, tell me and I’ll clear it. Just don’t want this to slip silently.',
    agoMs: 1.9 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },
  {
    id: 'cto-26',
    thread: 'cto-t-ea',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    toName: 'Carmen Ortiz',
    toEmail: 'carmen.ortiz@helixlabs.com',
    subject: 'Can you find 30 min with the CFO this week?',
    snippet: 'Need to walk Diane through the DR + Datadog spend',
    body: 'Carmen — can you find 30 minutes with Diane (CFO) before Friday? I need to pre-brief her on two spend asks: the us-west-2 DR region (~$18k/mo) and the Datadog renewal.\n\nPrefer late afternoon if her calendar allows. Thanks!',
    agoMs: 1.6 * DAY,
    isRead: true,
    folder: 'sent',
    labels: ['Finance']
  },

  // ── Meeting / calendar invites ───────────────────────────────────────
  {
    id: 'cto-27',
    thread: 'cto-t-mtg-pm',
    fromName: 'Marcus Webb',
    fromEmail: 'marcus.webb@helixlabs.com',
    subject: 'Invitation: INC-2291 Postmortem Review @ Thu 10:00 (45m)',
    snippet: 'Blameless review of the checkout outage',
    body: 'You’re invited to the INC-2291 postmortem review.\n\nWhen: Thursday 10:00–10:45\nWhere: Bridge / Zoom\nAgenda: timeline walkthrough, contributing factors, action-item assignment.\n\nPlease read the RCA doc beforehand. Blameless format — come ready to improve the system, not to assign fault.',
    agoMs: 3.5 * HOUR,
    isRead: false,
    labels: ['Engineering']
  },
  {
    id: 'cto-28',
    thread: 'cto-t-mtg-arch',
    fromName: 'Sofia Reyes',
    fromEmail: 'sofia.reyes@helixlabs.com',
    subject: 'Invitation: Architecture Review — RFC-0042 decision @ Tue 14:00',
    snippet: 'Final call on the billing-ledger direction',
    body: 'Invitation: Architecture Review.\n\nWhen: Tuesday 14:00–15:00\nWhere: Helix HQ — Mercator Room + Zoom\nAgenda: RFC-0042 spike results (event-sourced vs in-transaction ledger), latency numbers, final decision.\n\nDaniel and I will each present. Jordan makes the call.',
    agoMs: 1.4 * DAY,
    isRead: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-29',
    thread: 'cto-t-mtg-allhands',
    fromName: 'Carmen Ortiz',
    fromEmail: 'carmen.ortiz@helixlabs.com',
    subject: 'Invitation: Engineering All-Hands @ Fri 16:00',
    snippet: 'Monthly all-hands; you have a 10-min slot',
    body: 'Invitation: Engineering All-Hands.\n\nWhen: Friday 16:00–17:00\nWhere: Atrium + livestream\n\nJordan, you have a 10-minute slot for the "state of the platform." Carmen has reserved time after the demos. Send me anything you want on the screen by Thursday.',
    agoMs: 2.1 * DAY,
    isRead: true,
    labels: ['Engineering', 'HR']
  },

  // ── Receipts / transactional ─────────────────────────────────────────
  {
    id: 'cto-30',
    thread: 'cto-t-inv-aws',
    fromName: 'AWS Billing',
    fromEmail: 'no-reply@aws.amazon.com',
    subject: 'Your AWS invoice for May is available ($163,402.18)',
    snippet: 'Invoice 8841-2026-05 for account Helix Labs Prod',
    body: 'Your Amazon Web Services invoice is now available.\n\nAccount: Helix Labs Production (4471-9920-1183)\nInvoice number: 8841-2026-05\nBilling period: May 1–31, 2026\nTotal: $163,402.18 USD\n\nThe charge will be applied to your registered payment method. View the detailed billing report in the AWS console.',
    agoMs: 5 * DAY,
    isRead: true,
    labels: ['Finance', 'Vendors']
  },
  {
    id: 'cto-31',
    thread: 'cto-t-inv-ddog',
    fromName: 'Datadog Billing',
    fromEmail: 'billing@datadoghq.com',
    subject: 'Receipt: Datadog subscription — $26,150.00 charged',
    snippet: 'Monthly charge processed successfully',
    body: 'Thanks — your monthly Datadog charge was processed.\n\nAmount: $26,150.00 USD\nPlan: Pro + APM + Logs\nPayment method: Visa ending 4417\nReceipt #: DD-2026-0588\n\nThis covers June service. A PDF receipt is attached for your records.',
    agoMs: 6 * DAY,
    isRead: true,
    labels: ['Finance', 'Vendors']
  },
  {
    id: 'cto-32',
    thread: 'cto-t-inv-gh',
    fromName: 'GitHub',
    fromEmail: 'billing@github.com',
    subject: 'Your GitHub Enterprise receipt ($4,200.00)',
    snippet: 'Annual seats renewed for 84 users',
    body: 'Your GitHub Enterprise Cloud subscription renewed.\n\nSeats: 84\nAmount: $4,200.00 USD\nReceipt: GH-INV-99204\nPeriod: Jun 2026 – Jun 2027\n\nManage seats and billing from your organization settings.',
    agoMs: 7 * DAY,
    isRead: true,
    labels: ['Finance']
  },
  {
    id: 'cto-33',
    thread: 'cto-t-pwreset',
    fromName: 'Okta',
    fromEmail: 'noreply@okta.com',
    subject: 'Your password was reset',
    snippet: 'Confirmation that your Okta password changed',
    body: 'Hi Jordan,\n\nThis confirms your Helix Labs Okta password was reset on Jun 7 at 21:04 from a recognized device (macOS, San Francisco).\n\nIf this wasn’t you, contact security@helixlabs.com immediately and we’ll lock the account.\n\nThis is an automated message.',
    agoMs: 1.5 * DAY,
    isRead: true,
    labels: ['Security']
  },
  {
    id: 'cto-34',
    thread: 'cto-t-flight',
    fromName: 'United Airlines',
    fromEmail: 'receipts@united.com',
    subject: 'Your booking is confirmed — SFO ✈ SEA (Jun 23)',
    snippet: 'Confirmation NQ8W4P for Jordan Park',
    body: 'Your trip is confirmed.\n\nConfirmation: NQ8W4P\nFlight UA-2231: SFO 08:10 → SEA 10:02, Jun 23\nReturn UA-2288: SEA 18:40 → SFO 20:31, Jun 24\nSeat: 4C (Economy Plus)\n\nCheck in opens 24 hours before departure. Total charged: $612.40.',
    agoMs: 4.5 * DAY,
    isRead: true,
    labels: ['Personal']
  },

  // ── Newsletters / marketing (each with unsubscribe) ──────────────────
  {
    id: 'cto-35',
    thread: 'cto-t-nl-bytes',
    fromName: 'SRE Weekly',
    fromEmail: 'digest@sreweekly.com',
    subject: 'SRE Weekly #418: error budgets, eBPF, and the on-call tax',
    snippet: 'This week: rethinking error budgets at scale',
    body: 'Issue #418 is out.\n\n• Why your error budget policy fails under multi-tenant load\n• eBPF for production debugging without redeploys\n• The hidden cost of "the on-call tax" and how three teams cut it\n• Postmortem of the week: a DNS cache poisoning incident\n\nRead online or just reply with what you want more of.',
    agoMs: 2.3 * DAY,
    isRead: true,
    labels: ['Engineering'],
    unsubscribe: {
      httpUrl: 'https://sreweekly.com/unsub?u=jordan.park',
      oneClick: true
    }
  },
  {
    id: 'cto-36',
    thread: 'cto-t-nl-pragmatic',
    fromName: 'The Pragmatic Engineer',
    fromEmail: 'newsletter@pragmaticengineer.com',
    subject: 'Inside engineering ladders at hypergrowth startups',
    snippet: 'How fast-growing companies structure Staff+ roles',
    body: 'In this week’s deep dive: how hypergrowth companies define Staff, Principal, and Distinguished engineer roles — and where the ladders break.\n\nAlso: a reader Q&A on running architecture reviews that actually decide things, and notes from a CTO roundtable on AI tooling ROI.\n\nFull issue on the web.',
    agoMs: 4.2 * DAY,
    isRead: true,
    labels: ['Engineering'],
    unsubscribe: {
      httpUrl: 'https://pragmaticengineer.com/unsubscribe?id=8841',
      mailto: 'unsubscribe@pragmaticengineer.com',
      mailtoSubject: 'unsubscribe',
      oneClick: false
    }
  },
  {
    id: 'cto-37',
    thread: 'cto-t-nl-snowflake',
    fromName: 'Snowflake Marketing',
    fromEmail: 'events@marketing.snowflake.com',
    subject: 'Join us at Data Cloud Summit 2026 — CTO track',
    snippet: 'Register for the executive track in Las Vegas',
    body: 'Data Cloud Summit returns Sept 8–11 in Las Vegas.\n\nThe executive track features sessions on cost governance, data-AI architecture, and a CTO-only roundtable dinner. As a Snowflake customer you get a complimentary pass.\n\nRegister now — the exec track filled up last year.',
    agoMs: 6.5 * DAY,
    isRead: true,
    labels: ['Vendors'],
    unsubscribe: {
      httpUrl: 'https://marketing.snowflake.com/unsub?c=helixlabs',
      mailto: 'optout@marketing.snowflake.com',
      mailtoSubject: 'Unsubscribe',
      mailtoBody: 'Please remove jordan.park@helixlabs.com',
      oneClick: false
    }
  },
  {
    id: 'cto-38',
    thread: 'cto-t-nl-hn',
    fromName: 'Hacker Newsletter',
    fromEmail: 'kale@hackernewsletter.com',
    subject: 'Hacker Newsletter #720',
    snippet: 'The best of HN this week, curated',
    body: 'This week’s picks:\n\n• "We deleted our Kubernetes and went back to boring servers"\n• A from-scratch guide to writing a query planner\n• Postgres 17 performance benchmarks\n• The economics of running your own LLM inference\n\nEnjoy, and forward to a friend who’d like it.',
    agoMs: 5.5 * DAY,
    isRead: true,
    labels: ['Engineering'],
    unsubscribe: {
      httpUrl: 'https://hackernewsletter.com/unsubscribe/abc123',
      oneClick: true
    }
  },
  {
    id: 'cto-39',
    thread: 'cto-t-nl-aws',
    fromName: 'AWS Cloud',
    fromEmail: 'aws-marketing@amazon.com',
    subject: "What's new in AWS — June compute & networking",
    snippet: 'Graviton4 GA, new VPC features, and Savings Plans',
    body: 'This month in AWS:\n\n• Graviton4 instances now GA — up to 30% better price/performance\n• New VPC endpoint policies for finer-grained control\n• Compute Savings Plans now cover Lambda\n• A cost-optimization webinar for platform teams\n\nExplore the announcements in the console.',
    agoMs: 8 * DAY,
    isRead: true,
    labels: ['Vendors'],
    unsubscribe: {
      httpUrl: 'https://pages.awscloud.com/unsubscribe?e=jordan.park',
      oneClick: true
    }
  },
  {
    id: 'cto-40',
    thread: 'cto-t-nl-ld',
    fromName: 'LaunchDarkly',
    fromEmail: 'hello@launchdarkly.com',
    subject: 'Ship safer: progressive delivery patterns for platform teams',
    snippet: 'Feature flags beyond on/off — guarded releases',
    body: 'Hi Jordan,\n\nA practical guide to progressive delivery: ring deployments, automatic rollback on SLO breach, and how to wire flags into your incident response.\n\nWe also added a case study from a fintech that cut change-failure rate by 60%. Grab the PDF — no gate.',
    agoMs: 9 * DAY,
    isRead: true,
    labels: ['Vendors'],
    unsubscribe: {
      httpUrl: 'https://launchdarkly.com/email/unsub?t=9921',
      mailto: 'unsubscribe@launchdarkly.com',
      mailtoSubject: 'Unsubscribe me',
      oneClick: false
    }
  },

  // ── Social / casual personal ─────────────────────────────────────────
  {
    id: 'cto-41',
    thread: 'cto-t-social-mentor',
    fromName: 'Derek Olsen',
    fromEmail: 'derek.olsen@gmail.com',
    subject: 'long overdue — coffee when you’re back in Seattle?',
    snippet: 'Heard you’re flying up the 23rd',
    body: 'Jordan! It’s been too long. A little bird (LinkedIn) says you’re in Seattle on the 23rd.\n\nAny chance you’re free that evening? Would love to hear how Helix is going — and I’m thinking about my next move, could use your brain.\n\nNo pressure if the trip’s packed. Either way, good to see you exist. 😄',
    agoMs: 18 * HOUR,
    isRead: false,
    labels: ['Personal']
  },
  {
    id: 'cto-42',
    thread: 'cto-t-social-conf',
    fromName: 'Mei Tanaka',
    fromEmail: 'mei.tanaka@protonmail.com',
    subject: 'your talk got accepted!',
    snippet: 'QCon program committee said yes',
    body: 'Just saw the program — your "Reliability as a Product Feature" talk got accepted for QCon! Congrats, the committee was excited about it.\n\nWe’re on the same day. Drinks after? I want to steal your slides on error-budget policy. 😉\n\nThey’ll email logistics soon.',
    agoMs: 3.2 * DAY,
    isRead: true,
    labels: ['Personal']
  },
  {
    id: 'cto-43',
    thread: 'cto-t-social-bday',
    fromName: 'Carmen Ortiz',
    fromEmail: 'carmen.ortiz@helixlabs.com',
    subject: 'sign Priya’s birthday card (link inside, don’t tell her)',
    snippet: 'Group card for Priya — Friday is the day',
    body: 'Hey — Priya’s birthday is Friday and we’re doing a group e-card. Drop a line here: helixcards.io/priya-2026.\n\nKeep it on the down-low. Cake in the kitchen at 3pm if you’re in the office. 🎂',
    agoMs: 1.8 * DAY,
    isRead: true,
    labels: ['Personal', 'HR']
  },

  // ── FYI / informational updates ──────────────────────────────────────
  {
    id: 'cto-44',
    thread: 'cto-t-fyi-deploy',
    fromName: 'CI/CD Bot',
    fromEmail: 'ci@helixlabs.com',
    subject: '✅ Deploy succeeded: checkout-api v4.18.2 → production',
    snippet: 'Rolled out to 100% with no SLO regressions',
    body: 'Deployment complete.\n\nService: checkout-api\nVersion: v4.18.2 (commit 7f3a91c)\nStrategy: canary → 100% over 22 min\nSLO check: passed (latency p99 191ms, error rate 0.04%)\n\nIncludes the PgBouncer pool split and the analytics statement-timeout fix from INC-2291.',
    agoMs: 3.8 * HOUR,
    isRead: false,
    labels: ['Engineering']
  },
  {
    id: 'cto-45',
    thread: 'cto-t-fyi-status',
    fromName: 'Statuspage',
    fromEmail: 'notifications@statuspage.io',
    subject: 'Helix Labs — incident resolved: Checkout degraded',
    snippet: 'Status page incident marked resolved',
    body: 'The incident "Checkout API degraded performance" has been marked Resolved.\n\nDuration: 02:14–03:41 UTC\nImpact: elevated checkout errors for a subset of customers\nNext: a public postmortem will be posted within 5 business days.\n\nSubscribers have been notified.',
    agoMs: 4.2 * HOUR,
    isRead: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-46',
    thread: 'cto-t-fyi-dependabot',
    fromName: 'GitHub Dependabot',
    fromEmail: 'noreply@github.com',
    subject: '3 Dependabot alerts across helix-platform repos',
    snippet: 'One high-severity: prototype pollution in lodash',
    body: 'Dependabot found 3 new vulnerabilities in your repositories.\n\n• High: prototype pollution in lodash <4.17.21 (helix-web)\n• Moderate: ReDoS in semver (helix-api)\n• Low: header injection in a transitive dep (helix-jobs)\n\nAuto-fix PRs have been opened where possible. Review and merge from the Security tab.',
    agoMs: 1.6 * DAY,
    isRead: true,
    labels: ['Security', 'Engineering']
  },
  {
    id: 'cto-47',
    thread: 'cto-t-fyi-oncall',
    fromName: 'PagerDuty',
    fromEmail: 'noreply@pagerduty.com',
    subject: 'On-call schedule: you are secondary next week',
    snippet: 'Platform escalation policy — week of Jun 15',
    body: 'Heads up: for the week of Jun 15 you are listed as secondary on-call for the Platform escalation policy. Primary is Priya Nair.\n\nNo action needed unless you want to swap. Manage overrides in the PagerDuty schedule.',
    agoMs: 2.7 * DAY,
    isRead: true,
    labels: ['Engineering']
  },
  {
    id: 'cto-48',
    thread: 'cto-t-fyi-snow-usage',
    fromName: 'Snowflake',
    fromEmail: 'no-reply@snowflake.com',
    subject: 'Weekly usage summary — 1,204 credits consumed',
    snippet: 'Up 22% week-over-week; warehouse XL drove it',
    body: 'Your Snowflake weekly usage summary.\n\nCredits consumed: 1,204 (↑22% WoW)\nTop driver: the ANALYTICS_XL warehouse, mostly weekend backfills.\nStorage: 14.2 TB.\n\nConsider auto-suspend tuning on XL — it idled 31% of the week. Detailed breakdown in the console.',
    agoMs: 3.9 * DAY,
    isRead: true,
    labels: ['Vendors', 'Finance']
  },
  {
    id: 'cto-49',
    thread: 'cto-t-fyi-eng-update',
    fromName: 'Daniel Cho',
    fromEmail: 'daniel.cho@helixlabs.com',
    subject: 'FYI: search latency down 40% after the index rebuild',
    snippet: 'No action — just good news from the platform team',
    body: 'Quick win to share: the search index rebuild landed and p95 query latency dropped from 310ms to 185ms. No code changes, just the new analyzer + a sharding tweak.\n\nNo action needed — wanted it on your radar for the board reliability slide.',
    agoMs: 2.9 * DAY,
    isRead: true,
    labels: ['Engineering']
  },

  // ── Spam ─────────────────────────────────────────────────────────────
  {
    id: 'cto-50',
    thread: 'cto-t-spam-1',
    fromName: 'Gartner Awards',
    fromEmail: 'awards@gartner-recognition-intl.com',
    subject: 'Jordan, you’ve been NOMINATED: Top 50 CTOs of 2026 🏆',
    snippet: 'Claim your award profile before it expires',
    body: 'CONGRATULATIONS Jordan Park!\n\nYou have been selected for the prestigious Top 50 CTOs of 2026 list. To claim your award and feature in our printed gala magazine, simply confirm your details and the $1,950 listing fee.\n\nThis exclusive offer EXPIRES in 48 hours. Act now to secure your legacy!',
    agoMs: 1.7 * DAY,
    isRead: false,
    folder: 'spam',
    labels: []
  },
  {
    id: 'cto-51',
    thread: 'cto-t-spam-2',
    fromName: 'DevOps Solutions Pro',
    fromEmail: 'sales@cloudoptimize-deals.biz',
    subject: 'Cut your AWS bill 70% — guaranteed (free audit)',
    snippet: 'Our AI finds hidden savings in your cloud',
    body: 'Hi there,\n\nIs your cloud bill out of control? Our patented AI scans your AWS account and GUARANTEES 70% savings or your money back.\n\nJust grant us admin access via this link and we’ll start the free audit today. Limited slots! Reply STOP to opt out.',
    agoMs: 5.2 * DAY,
    isRead: true,
    folder: 'spam',
    labels: [],
    unsubscribe: {
      mailto: 'stop@cloudoptimize-deals.biz',
      mailtoSubject: 'STOP',
      oneClick: false
    }
  },

  // ── Archive ──────────────────────────────────────────────────────────
  {
    id: 'cto-52',
    thread: 'cto-t-arch-1',
    fromName: 'Sofia Reyes',
    fromEmail: 'sofia.reyes@helixlabs.com',
    subject: 'Q2 platform OKRs — final, locked',
    snippet: 'Closing the books on Q2 objectives',
    body: 'For the record — Q2 platform OKRs landed at 0.71 overall. Reliability OKR hit (2 nines improvement), the mesh migration partially slipped to Q3.\n\nArchiving the planning doc. Q3 draft starts in our next planning sync. Thanks for a solid quarter despite the incident load.',
    agoMs: 11 * DAY,
    isRead: true,
    folder: 'archive',
    labels: ['Engineering']
  },
  {
    id: 'cto-53',
    thread: 'cto-t-arch-2',
    fromName: 'Gregory Hahn',
    fromEmail: 'gregory.hahn@helixlabs.com',
    subject: 'Signed: AWS Enterprise Discount Program addendum',
    snippet: 'Fully executed; filed for your records',
    body: 'Closing the loop — the AWS EDP addendum is fully executed (3-year, $1.8M commit, 14% discount tier). Countersigned copy is in the contracts vault.\n\nNothing further needed from you. Archiving this thread.',
    agoMs: 13 * DAY,
    isRead: true,
    folder: 'archive',
    labels: ['Legal', 'Vendors', 'Finance']
  },
  {
    id: 'cto-54',
    thread: 'cto-t-arch-3',
    fromName: 'Carmen Ortiz',
    fromEmail: 'carmen.ortiz@helixlabs.com',
    subject: 'Recap: offsite logistics (done)',
    snippet: 'Everything booked for the leadership offsite',
    body: 'All set for the leadership offsite — venue confirmed (Sonoma, Jul 14–16), travel booked, agenda circulated.\n\nNo action from you until then. Archiving; I’ll resurface the agenda the week before.',
    agoMs: 12 * DAY,
    isRead: true,
    folder: 'archive',
    labels: ['Personal', 'HR']
  },
  {
    id: 'cto-55',
    thread: 'cto-t-ciso-alert',
    fromName: 'Helix Security Bot',
    fromEmail: 'soc@helixlabs.com',
    subject: '🔐 Automated alert: 14 failed Okta logins for an admin account',
    snippet: 'Brute-force pattern detected, then auto-locked',
    body: 'Automated security alert.\n\nAccount: svc-deploy@helixlabs.com (admin)\nEvent: 14 failed sign-ins in 3 minutes from 5 distinct IPs (TOR exit nodes).\nAction taken: account auto-locked, sessions revoked.\n\nNo successful auth occurred. The security team is reviewing. Reply or page #sec-oncall if you have context on this service account.',
    agoMs: 16 * HOUR,
    isRead: false,
    labels: ['Security']
  }
]
