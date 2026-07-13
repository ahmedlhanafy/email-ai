import type { Persona, SeedSpec } from './types'

const HOUR = 3600_000
const DAY = 24 * HOUR

export const persona: Persona = {
  id: 'engineer',
  label: 'Software Engineer',
  blurb: 'PR reviews, CI/CD failures, tickets, standups, on-call pages, recruiter spam, dev newsletters.',
  family: 'microsoft',
  profile: {
    email: 'sam.chen@helixlabs.com',
    displayName: 'Sam Chen',
    aliases: ['sam.chen@helixlabs.com']
  },
  signature: 'Sam Chen\nSoftware Engineer, Helix Labs'
}

export const messages: SeedSpec[] = [
  // ===== THREAD: PR review back-and-forth (eng-t-pr) =====
  {
    id: 'eng-1',
    thread: 'eng-t-pr',
    fromName: 'GitHub',
    fromEmail: 'notifications@github.com',
    subject: '[helixlabs/billing-svc] Review requested: Add idempotency keys to charge endpoint (#1842)',
    snippet: 'Priya Natarajan requested your review on pull request',
    body: 'Priya Natarajan requested your review on #1842.\n\nThis PR adds idempotency keys to the POST /charges endpoint so retried requests do not double-charge. Touches the payments handler and adds a Redis lookup.\n\n+248 -31 across 7 files. 2 commits.\n\nReview here: https://github.com/helixlabs/billing-svc/pull/1842',
    agoMs: 5 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-2',
    thread: 'eng-t-pr',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Priya Natarajan',
    toEmail: 'priya.natarajan@helixlabs.com',
    subject: 'Re: [helixlabs/billing-svc] Review requested: Add idempotency keys to charge endpoint (#1842)',
    snippet: 'Looks solid overall, two blocking comments on the Redis TTL',
    body: 'Hey Priya,\n\nLooks solid overall. Two blocking things before I approve:\n\n1. The idempotency key TTL is hardcoded to 60s — under retry storms our clients back off up to 5 min, so we will still double-charge. Bump to 24h to be safe.\n2. You are storing the raw card token in the dedup value. Store a hash instead.\n\nThe rest is great, nice test coverage. Re-request once those are in.\n\nSam',
    agoMs: 4 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },
  {
    id: 'eng-3',
    thread: 'eng-t-pr',
    fromName: 'Priya Natarajan',
    fromEmail: 'priya.natarajan@helixlabs.com',
    subject: 'Re: [helixlabs/billing-svc] Review requested: Add idempotency keys to charge endpoint (#1842)',
    snippet: 'Both fixed and pushed, TTL is 24h now and value is hashed',
    body: 'Thanks Sam, both fixed and pushed.\n\nTTL is now 24h (config-driven, defaults in app.yaml). Dedup value is a SHA-256 of the token + amount. Added a test for the retry-after-expiry case too.\n\nCan you take another pass when you get a sec? Would love to merge before the Friday release cut.\n\nPriya',
    agoMs: 2 * HOUR,
    isRead: false,
    isStarred: true,
    folder: 'inbox',
    labels: ['Engineering']
  },

  // ===== THREAD: flaky test investigation (eng-t-flaky) =====
  {
    id: 'eng-4',
    thread: 'eng-t-flaky',
    fromName: 'Marcus Webb',
    fromEmail: 'marcus.webb@helixlabs.com',
    subject: 'auth-svc integration suite is flaky again — test_token_refresh',
    snippet: 'Third red build today on main, all the same test',
    body: 'Sam — main has gone red three times today on auth-svc, always test_token_refresh_concurrent. Reruns pass.\n\nMy hunch is the fake clock in the test harness is not isolated between cases, so a leftover timer fires. You wrote that harness last quarter — any idea where to start?\n\nIt is blocking everyone trying to merge. Tagging it P2 for now.',
    agoMs: 3 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-5',
    thread: 'eng-t-flaky',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Marcus Webb',
    toEmail: 'marcus.webb@helixlabs.com',
    subject: 'Re: auth-svc integration suite is flaky again — test_token_refresh',
    snippet: 'Found it — shared clock singleton, sending a fix',
    body: 'Found it. The FakeClock is a module-level singleton, so when two refresh tests run in the same worker the second one inherits advanced time and the refresh window has already elapsed.\n\nFix is to make the fixture function-scoped and reset on teardown. Opening a PR now (#1851). Should kill the flake.\n\nSam',
    agoMs: 2 * DAY - 6 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },
  {
    id: 'eng-6',
    thread: 'eng-t-flaky',
    fromName: 'Marcus Webb',
    fromEmail: 'marcus.webb@helixlabs.com',
    subject: 'Re: auth-svc integration suite is flaky again — test_token_refresh',
    snippet: 'Merged, 40 green runs in a row now. You are a lifesaver',
    body: 'Merged #1851 and kicked off the nightly loop — 40 green runs in a row, no flake. You are a lifesaver.\n\nI un-quarantined the test. Closing the ticket.',
    agoMs: 2 * DAY - 14 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering']
  },

  // ===== THREAD: incident page + follow-up (eng-t-incident) =====
  {
    id: 'eng-7',
    thread: 'eng-t-incident',
    fromName: 'PagerDuty',
    fromEmail: 'noreply@pagerduty.com',
    subject: '[TRIGGERED] P1: billing-svc 5xx rate above 5% (INC-4471)',
    snippet: 'You are on-call. Charge endpoint error rate spiking',
    body: 'TRIGGERED at 02:14 UTC\n\nService: billing-svc (production)\nPolicy: Billing On-Call — you are the current responder\n\nP1: HTTP 5xx rate on /charges crossed 5% (currently 11.3%) for 4 consecutive minutes.\n\nAck: https://helixlabs.pagerduty.com/incidents/INC-4471\nDashboard: https://grafana.helixlabs.com/d/billing',
    agoMs: 6 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-8',
    thread: 'eng-t-incident',
    fromName: 'PagerDuty',
    fromEmail: 'noreply@pagerduty.com',
    subject: '[RESOLVED] P1: billing-svc 5xx rate above 5% (INC-4471)',
    snippet: 'Resolved by Sam Chen after 38 minutes',
    body: 'RESOLVED at 02:52 UTC by Sam Chen.\n\nDuration: 38m. The 5xx rate is back under 0.2%.\n\nRoot cause noted in the incident: a Redis connection pool exhaustion after a deploy. Mitigation: pool size raised from 20 to 80 and a leaked connection closed.\n\nPlease file the post-incident review within 48h.',
    agoMs: 6 * DAY - 1 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-9',
    thread: 'eng-t-incident',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    subject: 'Re: INC-4471 — need the postmortem doc by Thursday',
    snippet: 'Thanks for jumping on this at 2am. Need the writeup',
    body: 'Sam — thanks for jumping on INC-4471 at 2am, that was a clean recovery.\n\nCan you own the postmortem? I need the writeup in the shared doc before the eng all-hands Thursday so we can walk through the action items. The big one is figuring out why the pool leaked at all, not just bumping the size.\n\nLet me know if you want a hand. Appreciate it.\n\nJordan',
    agoMs: 5 * DAY,
    isRead: false,
    isStarred: true,
    folder: 'inbox',
    labels: ['Engineering']
  },

  // ===== THREAD: design-review (eng-t-design) =====
  {
    id: 'eng-10',
    thread: 'eng-t-design',
    fromName: 'Lena Ortiz',
    fromEmail: 'lena.ortiz@helixlabs.com',
    subject: 'Design review: new checkout flow — your input on the API contract',
    snippet: 'Sharing the Figma, need eng feasibility on the step-up auth',
    body: 'Hi Sam,\n\nSharing the Figma for the redesigned checkout: https://figma.com/helixlabs/checkout-v2\n\nThe flow now does step-up auth (3DS) inline rather than redirecting. Before I finalize, I need eng feasibility — can the billing API return a challenge token mid-flow without dropping the session?\n\nCould you sanity-check the two screens marked "ENG?" and leave comments? Trying to lock the spec by next Tuesday.\n\nThanks!\nLena',
    agoMs: 4 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-11',
    thread: 'eng-t-design',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Lena Ortiz',
    toEmail: 'lena.ortiz@helixlabs.com',
    subject: 'Re: Design review: new checkout flow — your input on the API contract',
    snippet: 'Inline 3DS is doable, but one screen needs a rethink',
    body: 'Hi Lena,\n\nInline 3DS is doable — the gateway already returns a challenge token, we just have not surfaced it. I can expose it on the existing /charges response with a "requires_action" status.\n\nThe second "ENG?" screen is a problem: it assumes the challenge resolves in under 2s, but bank 3DS can take 30s+. We should show a pending state with a spinner and poll, not block the button.\n\nLeft detailed comments in Figma. Happy to pair before Tuesday.\n\nSam',
    agoMs: 3 * DAY - 2 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },

  // ===== THREAD: recruiter exchange (eng-t-recruit) =====
  {
    id: 'eng-12',
    thread: 'eng-t-recruit',
    fromName: 'Dana Kowalski',
    fromEmail: 'dana@brightpathtalent.com',
    subject: 'Staff Engineer role at a Series C fintech — open to chatting?',
    snippet: 'Came across your work on distributed payments, big fan',
    body: 'Hi Sam,\n\nDana here from BrightPath Talent. I came across your background in distributed payments systems and was genuinely impressed.\n\nI am working with a Series C fintech (think modern treasury infra) hiring a Staff Engineer. Comp is $260-310k base + meaningful equity, fully remote.\n\nWould you be open to a 15-minute call this week to hear more? No pressure at all.\n\nBest,\nDana Kowalski',
    agoMs: 7 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['Personal']
  },
  {
    id: 'eng-13',
    thread: 'eng-t-recruit',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Dana Kowalski',
    toEmail: 'dana@brightpathtalent.com',
    subject: 'Re: Staff Engineer role at a Series C fintech — open to chatting?',
    snippet: 'Happy where I am but curious — can you share the company',
    body: 'Hi Dana,\n\nThanks for reaching out, and appreciate the kind words. I am pretty happy at Helix right now, but I am always curious about the space.\n\nBefore a call — can you share which company it is and a rough sense of the team size and on-call expectations? That tends to be the deciding factor for me.\n\nThanks,\nSam',
    agoMs: 6 * DAY - 3 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Personal']
  },
  {
    id: 'eng-14',
    thread: 'eng-t-recruit',
    fromName: 'Dana Kowalski',
    fromEmail: 'dana@brightpathtalent.com',
    subject: 'Re: Staff Engineer role at a Series C fintech — open to chatting?',
    snippet: 'It is Meridian Pay — team of 12, one week on-call in six',
    body: 'Great questions Sam.\n\nThe company is Meridian Pay. Platform team is 12 engineers, growing to 18 this year. On-call is one week in six with a comp day after. They explicitly protect deep-work time — no standing meetings on Wednesdays.\n\nIf that sounds workable, I can set up an intro with their VP Eng. Just say the word.\n\nDana',
    agoMs: 5 * DAY - 5 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Personal']
  },

  // ===== THREAD: standup / sprint planning (eng-t-sprint) =====
  {
    id: 'eng-15',
    thread: 'eng-t-sprint',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    subject: 'Sprint 31 planning — please move your tickets by EOD Monday',
    snippet: 'Grooming is Tuesday, capacity looks tight',
    body: 'Team,\n\nSprint 31 planning is Tuesday 10am. Two asks before then:\n\n1. Drag your committed tickets into the Sprint 31 column on the board by EOD Monday so capacity is accurate.\n2. Flag anything carrying over from 30 with a note on why.\n\nWe are slightly over capacity so we will likely cut the lowest-priority item together. Come ready to argue for yours.\n\nJordan',
    agoMs: 2 * DAY,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-16',
    thread: 'eng-t-sprint',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Jordan Park',
    toEmail: 'jordan.park@helixlabs.com',
    subject: 'Re: Sprint 31 planning — please move your tickets by EOD Monday',
    snippet: 'Moved mine. Carrying over the Redis pool leak RCA',
    body: 'Jordan — board is updated.\n\nCarrying over one ticket from Sprint 30: the Redis pool-leak root cause from INC-4471. I scoped it bigger after the incident, it is not just a config bump. Marked it 3 points.\n\nSee you Tuesday.\n\nSam',
    agoMs: 1 * DAY - 8 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },

  // ===== ACTION-NEEDED standalone =====
  {
    id: 'eng-17',
    thread: 'eng-t-17',
    fromName: 'Linear',
    fromEmail: 'notifications@linear.app',
    subject: 'HEL-2207 assigned to you: Migrate billing-svc off deprecated SDK v2',
    snippet: 'Jordan Park assigned a P1 due Friday',
    body: 'Jordan Park assigned HEL-2207 to you.\n\nTitle: Migrate billing-svc off deprecated SDK v2\nPriority: Urgent (P1)\nDue: Friday\n\nDescription: The payments SDK v2 reaches end-of-life next month and stops receiving security patches. Migrate to v3, which changes the webhook signature scheme. Coordinate with the platform team on the shared verify helper.\n\nView: https://linear.app/helixlabs/issue/HEL-2207',
    agoMs: 22 * HOUR,
    isRead: false,
    isStarred: true,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-18',
    thread: 'eng-t-18',
    fromName: 'Platform Team',
    fromEmail: 'platform@helixlabs.com',
    subject: 'ACTION REQUIRED: rotate your prod DB credentials before June 12',
    snippet: 'Old credentials are revoked Friday, no exceptions',
    body: 'Hi Sam,\n\nWe are rotating all production database credentials as part of the quarterly security sweep. Your service account billing-svc-prod has a credential expiring June 12.\n\nPlease pull the new secret from Vault (path: secret/billing-svc/db) and deploy before then. Old credentials are hard-revoked Friday — services still using them will fail to connect. No exceptions this cycle.\n\nDocs and a one-liner script are in the runbook.\n\nThanks,\nPlatform',
    agoMs: 20 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-19',
    thread: 'eng-t-19',
    fromName: 'GitLab',
    fromEmail: 'gitlab@helixlabs.com',
    subject: 'Pipeline #88213 failed on main — billing-svc (deploy stage)',
    snippet: 'Job deploy:prod failed: image push timed out',
    body: 'Pipeline #88213 failed.\n\nProject: helixlabs/billing-svc\nBranch: main\nFailed job: deploy:prod\nReason: docker push to registry timed out after 600s (registry 503s).\n\nThe build and test stages passed. Deploy is blocked, so the idempotency fix is not live yet. Retry the job or escalate to platform if the registry is still erroring.\n\nLogs: https://gitlab.helixlabs.com/billing-svc/-/pipelines/88213',
    agoMs: 9 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-20',
    thread: 'eng-t-20',
    fromName: 'Aisha Rahman',
    fromEmail: 'aisha.rahman@helixlabs.com',
    subject: 'Can you approve my merge-conflict resolution on the shared schema?',
    snippet: 'I rebased onto your migration, want a second pair of eyes',
    body: 'Hey Sam,\n\nI rebased my branch onto your latest migration and had to resolve a conflict in schema.sql — both of us added a column to the charges table. I kept both but reordered the indexes.\n\nSince you own that table, can you look at the conflict resolution before I merge? I do not want to break your idempotency index. Diff is small, two minutes tops.\n\nNeed to merge today if possible.\n\nAisha',
    agoMs: 7 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-21',
    thread: 'eng-t-21',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    subject: 'Need your interview feedback on the backend candidate by tomorrow',
    snippet: 'You interviewed Tomás yesterday, scorecard is empty',
    body: 'Sam — you did the systems-design loop with Tomás Vidal yesterday but the scorecard is still blank. Recruiting needs all feedback in before the debrief at 3pm tomorrow or we lose the slot.\n\nJust a hire/no-hire with a couple of bullets is fine if you are slammed. Please get it in.\n\nJordan',
    agoMs: 11 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering', 'HR']
  },
  {
    id: 'eng-22',
    thread: 'eng-t-22',
    fromName: 'Security Team',
    fromEmail: 'security@helixlabs.com',
    subject: 'Dependabot: critical CVE in your service (lodash) — patch this week',
    snippet: 'billing-svc pins a vulnerable lodash, fix available',
    body: 'Automated alert.\n\nService billing-svc depends on lodash 4.17.19, which has a critical prototype-pollution CVE (CVE-2021-23337). A patched release (4.17.21) is available with no breaking changes.\n\nPlease bump and deploy by end of week. The dependency dashboard flags this red against your team. A pre-filled PR has been opened: #1855.',
    agoMs: 16 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-23',
    thread: 'eng-t-23',
    fromName: 'Raj Patel',
    fromEmail: 'raj.patel@helixlabs.com',
    subject: 'Decision needed: do we ship the partial refunds feature without the audit log?',
    snippet: 'Audit log slipped, PM wants to ship anyway — your call',
    body: 'Sam,\n\nThe partial-refunds feature is code-complete but the audit-log piece slipped — it will take another 3 days. The PM wants to ship the refund flow now and add the log next sprint.\n\nYou own compliance sign-off for billing. Are you comfortable shipping refunds without an audit trail, or is the log a hard blocker? Need a yes/no by tomorrow so we can plan the release.\n\nRaj',
    agoMs: 13 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering']
  },

  // ===== AWAITING-REPLY (persona sent, waiting) =====
  {
    id: 'eng-24',
    thread: 'eng-t-24',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Platform Team',
    toEmail: 'platform@helixlabs.com',
    subject: 'Can we get a shared webhook-verify helper for SDK v3?',
    snippet: 'Three teams are about to write this — central one?',
    body: 'Hi platform folks,\n\nThe SDK v3 migration (HEL-2207) changes the webhook signature scheme. Billing, payouts, and notifications all need to verify v3 signatures.\n\nRather than three copies, could platform own a small shared verify helper in the common lib? Happy to write the first cut if you bless the package location.\n\nLet me know — I am blocked on this for the Friday migration.\n\nSam',
    agoMs: 18 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },
  {
    id: 'eng-25',
    thread: 'eng-t-25',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'Lena Ortiz',
    toEmail: 'lena.ortiz@helixlabs.com',
    subject: 'Spinner copy for the 3DS pending state?',
    snippet: 'Need the loading-state microcopy to finish the screen',
    body: 'Hi Lena,\n\nI am wiring up the pending state for inline 3DS. Can you give me the microcopy for the spinner and the timeout case? Right now I have a placeholder "Verifying with your bank…" but it should match your tone.\n\nNo rush, just need it before I open the PR Thursday.\n\nSam',
    agoMs: 1 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Engineering']
  },
  {
    id: 'eng-26',
    thread: 'eng-t-26',
    fromName: 'Sam Chen',
    fromEmail: 'sam.chen@helixlabs.com',
    toName: 'IT Helpdesk',
    toEmail: 'helpdesk@helixlabs.com',
    subject: 'Laptop replacement — battery swelling, ticket IT-9921',
    snippet: 'Following up, the battery is visibly bulging now',
    body: 'Hi IT,\n\nFollowing up on ticket IT-9921 from last week. The battery on my work laptop is now visibly bulging and the trackpad is lifting. I think this is a safety issue at this point.\n\nCan we expedite the replacement? Happy to drop the machine off today. Let me know the process.\n\nThanks,\nSam',
    agoMs: 2 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'sent',
    labels: ['Personal']
  },

  // ===== NEWSLETTERS / marketing (each with unsubscribe) =====
  {
    id: 'eng-27',
    thread: 'eng-t-27',
    fromName: 'JavaScript Weekly',
    fromEmail: 'newsletter@javascriptweekly.com',
    subject: 'JavaScript Weekly #689 — Node 22 ships, the case against barrel files',
    snippet: 'Node 22 LTS, a deep dive on structuredClone, and more',
    body: 'Issue #689\n\n• Node 22 hits LTS — what is actually new (and what to skip).\n• The case against barrel files: how index.ts re-exports wreck your bundle size.\n• A surprisingly good structuredClone deep dive.\n• Bun 1.2 benchmarks, with the caveats nobody mentions.\n\nRead online or just skim the links above.',
    agoMs: 1 * DAY + 5 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Notifications'],
    unsubscribe: {
      httpUrl: 'https://javascriptweekly.com/unsubscribe?token=a8f3',
      oneClick: true
    }
  },
  {
    id: 'eng-28',
    thread: 'eng-t-28',
    fromName: 'The Rust & Infra Digest',
    fromEmail: 'hello@rustinfradigest.dev',
    subject: 'Async cancellation footguns, and a tokio scheduler walkthrough',
    snippet: 'Why your select! drops futures, plus tokio internals',
    body: 'This week:\n\n• Async cancellation footguns — why select! silently drops the losing future and how it corrupts state.\n• A guided tour of the tokio multi-threaded scheduler, work-stealing and all.\n• A new crate for typed Redis pools (relevant to anyone who just had a pool-exhaustion incident…).\n\nAs always, no fluff. See you next Tuesday.',
    agoMs: 3 * DAY + 6 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Notifications'],
    unsubscribe: {
      httpUrl: 'https://rustinfradigest.dev/unsub?u=sam',
      mailto: 'unsubscribe@rustinfradigest.dev',
      mailtoSubject: 'unsubscribe',
      oneClick: false
    }
  },
  {
    id: 'eng-29',
    thread: 'eng-t-29',
    fromName: 'Changelog Weekly',
    fromEmail: 'team@changelog.com',
    subject: 'The state of open source funding, and a chat with the SQLite maintainers',
    snippet: 'Who pays for the code you depend on?',
    body: 'In this issue:\n\n• A long read on open-source funding models — and why so many critical libs have one unpaid maintainer.\n• Our podcast with the SQLite team on testing discipline (they have more tests than you).\n• Tooling we are loving this week, including a tiny new TUI for reading logs.\n\nGrab a coffee and dig in.',
    agoMs: 5 * DAY + 3 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Notifications'],
    unsubscribe: {
      httpUrl: 'https://changelog.com/unsubscribe/sam-chen',
      oneClick: true
    }
  },
  {
    id: 'eng-30',
    thread: 'eng-t-30',
    fromName: 'DataDog',
    fromEmail: 'marketing@datadoghq.com',
    subject: 'Webinar: Cutting your observability bill by 40% without losing signal',
    snippet: 'Join us Thursday to learn cardinality control',
    body: 'Hi Sam,\n\nObservability costs are spiraling for most teams. Join our live webinar Thursday at 11am PT where our SREs walk through cardinality control, smart sampling, and log-tier routing to cut spend without losing the signals that matter during incidents.\n\nLive Q&A at the end. Can not make it? Register anyway and we will send the recording.\n\nReserve your spot.',
    agoMs: 4 * DAY + 7 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Notifications'],
    unsubscribe: {
      httpUrl: 'https://datadoghq.com/email/unsubscribe?e=sam',
      mailto: 'optout@datadoghq.com',
      mailtoSubject: 'unsubscribe',
      mailtoBody: 'Please remove me from marketing emails.',
      oneClick: false
    }
  },
  {
    id: 'eng-31',
    thread: 'eng-t-31',
    fromName: 'GitHub Blog',
    fromEmail: 'noreply@github-blog.com',
    subject: 'New: Copilot workspace, larger runners, and Actions cache improvements',
    snippet: 'Product roundup for May, plus a few deprecations',
    body: 'The May product roundup:\n\n• Copilot Workspace is now in public preview for all orgs.\n• Larger hosted runners (up to 64 cores) are GA.\n• Actions cache eviction is smarter — fewer cold builds.\n• Heads up: two older runner images are deprecated June 30.\n\nFull notes and migration guides on the blog.',
    agoMs: 6 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Notifications'],
    unsubscribe: {
      httpUrl: 'https://github-blog.com/unsubscribe?id=88231',
      oneClick: true
    }
  },
  {
    id: 'eng-32',
    thread: 'eng-t-32',
    fromName: 'Pragmatic Engineer',
    fromEmail: 'newsletter@pragmaticengineer.com',
    subject: 'Inside a payments outage: a teardown of last month’s industry incident',
    snippet: 'What actually went wrong, and the lessons for on-call',
    body: 'This week is a deep teardown of a high-profile payments outage from last month — reconstructed from the public postmortem and a few insider notes.\n\nThe short version: a connection-pool misconfiguration cascaded under retry load. Sound familiar? There are real lessons here for anyone running on-call for money-moving systems.\n\nFull piece for subscribers below.',
    agoMs: 8 * DAY,
    isRead: true,
    folder: 'inbox',
    labels: ['Notifications'],
    unsubscribe: {
      httpUrl: 'https://pragmaticengineer.com/unsubscribe',
      mailto: 'unsub@pragmaticengineer.com',
      mailtoSubject: 'unsubscribe me',
      oneClick: false
    }
  },

  // ===== RECEIPTS / transactional =====
  {
    id: 'eng-33',
    thread: 'eng-t-33',
    fromName: 'JetBrains',
    fromEmail: 'billing@jetbrains.com',
    subject: 'Your JetBrains All Products Pack subscription renewed — $289.00',
    snippet: 'Receipt for your annual personal subscription',
    body: 'Thanks for your continued subscription.\n\nProduct: All Products Pack (Personal, annual)\nAmount: $289.00 USD\nPayment: Visa ending 4012\nInvoice: JB-2026-558210\nNext renewal: June 6, 2027\n\nYou can download the invoice PDF or manage your subscription from your JetBrains account.',
    agoMs: 2 * DAY + 9 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Finance']
  },
  {
    id: 'eng-34',
    thread: 'eng-t-34',
    fromName: 'Amazon.com',
    fromEmail: 'auto-confirm@amazon.com',
    subject: 'Your order has shipped: Anker USB-C hub and 2 other items',
    snippet: 'Arriving tomorrow by 8pm, order 112-4485590',
    body: 'Hello Sam,\n\nYour order has shipped and is arriving tomorrow by 8pm.\n\nOrder 112-4485590-7781042\n• Anker 7-in-1 USB-C Hub — $49.99\n• Mechanical keyboard wrist rest — $24.95\n• USB-C to USB-C cable (2-pack) — $13.99\n\nOrder total: $94.62 (Visa ending 4012)\n\nTrack your package from Your Orders.',
    agoMs: 1 * DAY + 11 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Finance']
  },
  {
    id: 'eng-35',
    thread: 'eng-t-35',
    fromName: 'Vercel',
    fromEmail: 'receipts@vercel.com',
    subject: 'Receipt from Vercel — Pro plan, $20.00',
    snippet: 'Monthly invoice for your personal Pro account',
    body: 'Receipt\n\nPlan: Pro (personal)\nBilling period: June 1 – June 30\nAmount: $20.00 USD\nCard: Mastercard ending 7745\nInvoice: 9F2A-0612\n\nNo action needed. This is an automated receipt for your records.',
    agoMs: 6 * DAY + 10 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Finance']
  },
  {
    id: 'eng-36',
    thread: 'eng-t-36',
    fromName: 'GitHub',
    fromEmail: 'noreply@github.com',
    subject: 'A new personal access token was created on your account',
    snippet: 'Token "ci-deploy-local" created — was this you?',
    body: 'A new personal access token ("ci-deploy-local") was just created on your GitHub account.\n\nScopes: repo, workflow\nCreated: just now from IP 73.x.x.x (San Francisco, US)\n\nIf this was you, no action is needed. If you do not recognize this, revoke the token immediately and reset your password.',
    agoMs: 14 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Notifications', 'Finance']
  },
  {
    id: 'eng-37',
    thread: 'eng-t-37',
    fromName: 'Linear',
    fromEmail: 'accounts@linear.app',
    subject: 'Password reset requested for your Linear account',
    snippet: 'Click to reset, link expires in 30 minutes',
    body: 'We received a request to reset the password for the Linear account associated with sam.chen@helixlabs.com.\n\nReset your password (link expires in 30 minutes): https://linear.app/reset?t=ze91x\n\nIf you did not request this, you can safely ignore this email — your password will not change.',
    agoMs: 10 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Notifications']
  },

  // ===== MEETING / calendar invites =====
  {
    id: 'eng-38',
    thread: 'eng-t-38',
    fromName: 'Jordan Park',
    fromEmail: 'jordan.park@helixlabs.com',
    subject: 'Invitation: 1:1 Sam / Jordan @ Wed 2:00pm (weekly)',
    snippet: 'Recurring 30-min, your agenda items welcome',
    body: 'You are invited to a recurring event.\n\n1:1 Sam / Jordan\nWednesday 2:00pm – 2:30pm (weekly)\nLocation: Meet link in invite\n\nAgenda doc is shared — drop your topics in before we meet. This week I want to talk through the SDK v3 migration timeline and your career-ladder goals for the half.\n\nAccept · Tentative · Decline',
    agoMs: 1 * DAY + 1 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-39',
    thread: 'eng-t-39',
    fromName: 'Lena Ortiz',
    fromEmail: 'lena.ortiz@helixlabs.com',
    subject: 'Invitation: Checkout v2 design + eng sync @ Tue 11:00am',
    snippet: 'Locking the spec, need you and Raj there',
    body: 'Invitation: Checkout v2 design + eng sync\nTuesday 11:00am – 12:00pm\nGuests: Sam Chen, Raj Patel, Lena Ortiz\n\nGoal: walk through the inline 3DS feasibility comments and lock the spec so eng can start. Please come having skimmed the latest Figma frames.\n\nAccept · Tentative · Decline',
    agoMs: 1 * DAY + 7 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-40',
    thread: 'eng-t-40',
    fromName: 'Helix People Ops',
    fromEmail: 'peopleops@helixlabs.com',
    subject: 'Invitation: All Hands — Q2 Engineering Review @ Thu 4:00pm',
    snippet: 'Company-wide, incident learnings on the agenda',
    body: 'Invitation: Q2 Engineering All Hands\nThursday 4:00pm – 5:00pm\nLocation: Main hall + livestream link\n\nAgenda includes the quarterly reliability review (INC-4471 will be discussed), the SDK v3 migration plan, and team Q&A with Jordan and the CTO.\n\nAccept · Tentative · Decline',
    agoMs: 3 * DAY + 1 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering', 'HR']
  },

  // ===== SOCIAL / casual personal =====
  {
    id: 'eng-41',
    thread: 'eng-t-41',
    fromName: 'Marcus Webb',
    fromEmail: 'marcus.webb@helixlabs.com',
    subject: 'climbing gym friday after work?',
    snippet: 'New bouldering routes just got set, you in?',
    body: 'yo — the gym reset all the boulder routes today, supposedly some brutal new V5s. wanna go friday after the release cut? we earned it after this week.\n\nraj might come too. lmk',
    agoMs: 12 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Personal']
  },
  {
    id: 'eng-42',
    thread: 'eng-t-42',
    fromName: 'Mom',
    fromEmail: 'helen.chen.sf@gmail.com',
    subject: 'dinner sunday?',
    snippet: 'Making dumplings, bring that nice colleague if you want',
    body: 'Sammy,\n\nAre you coming for dinner Sunday? I am making dumplings and your dad bought way too much napa cabbage again.\n\nBring a friend if you like — that Priya you mentioned sounds lovely. Let me know a headcount by Saturday.\n\nLove, Mom',
    agoMs: 1 * DAY + 14 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Personal']
  },
  {
    id: 'eng-43',
    thread: 'eng-t-43',
    fromName: 'Devon Brooks',
    fromEmail: 'devon.brooks@gmail.com',
    subject: 're: that side project idea',
    snippet: 'Still thinking about the CLI tool we sketched out',
    body: 'hey Sam,\n\nstill can not stop thinking about that little CLI we sketched at the bar — the one that lints your git commit messages and roasts you for "fix stuff". i hacked a prototype this weekend, it is dumb but it works.\n\nwant to grab a coffee and see if it has legs? no pressure, mostly an excuse to hang.',
    agoMs: 4 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Personal']
  },

  // ===== FYI / informational =====
  {
    id: 'eng-44',
    thread: 'eng-t-44',
    fromName: 'Helix Status',
    fromEmail: 'status@helixlabs.com',
    subject: 'Scheduled maintenance: registry upgrade Saturday 1–3am UTC',
    snippet: 'CI image pushes will be unavailable during the window',
    body: 'Heads up: we are upgrading the container registry Saturday 1–3am UTC.\n\nDuring the window, CI image pushes and deploys will fail. Pulls of already-cached images are unaffected. Plan deploys around it.\n\nNo action needed unless you have a release scheduled in that window — if so, reschedule.',
    agoMs: 1 * DAY + 18 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-45',
    thread: 'eng-t-45',
    fromName: 'Aisha Rahman',
    fromEmail: 'aisha.rahman@helixlabs.com',
    subject: 'FYI: I bumped the eslint config, expect new warnings',
    snippet: 'Turned on no-floating-promises repo-wide',
    body: 'Quick FYI — I merged the shared eslint update. It turns on @typescript-eslint/no-floating-promises across all services.\n\nYou will probably see a handful of new warnings in billing-svc where we fire-and-forget. Most are harmless but a couple in the webhook path are real. Not urgent, just did not want it to surprise you.\n\nAisha',
    agoMs: 2 * DAY + 16 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering']
  },
  {
    id: 'eng-46',
    thread: 'eng-t-46',
    fromName: 'Helix People Ops',
    fromEmail: 'peopleops@helixlabs.com',
    subject: 'Reminder: submit your Q2 self-review by June 20',
    snippet: 'The review window is open in the HR portal',
    body: 'Hi Sam,\n\nThe Q2 review cycle is open. Please complete your self-review in the HR portal by June 20. Your manager (Jordan Park) and two peer reviewers have also been requested.\n\nIt takes about 30 minutes. Link and the rubric are in the portal. Reach out to People Ops with any questions.\n\nThanks!',
    agoMs: 3 * DAY + 8 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['HR']
  },
  {
    id: 'eng-47',
    thread: 'eng-t-47',
    fromName: 'GitHub',
    fromEmail: 'notifications@github.com',
    subject: '[helixlabs/billing-svc] Aisha commented on #1842',
    snippet: 'Aisha: nice, the hashed dedup value is much cleaner',
    body: 'Aisha Rahman commented on pull request #1842:\n\n"Nice — the hashed dedup value is much cleaner than what we had in payouts-svc. Mind if I copy this pattern over there? Also approving since Sam already covered the TTL stuff."\n\nView the comment on GitHub.',
    agoMs: 1 * DAY + 20 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-48',
    thread: 'eng-t-48',
    fromName: 'Stack Overflow',
    fromEmail: 'do-not-reply@stackoverflow.email',
    subject: 'Your answer was accepted (+15) and earned the "Nice Answer" badge',
    snippet: 'Your answer on goroutine leak detection was accepted',
    body: 'Good news!\n\nYour answer to "How do I detect a goroutine leak in tests?" was accepted by the asker and is now at +12 votes, earning you the Nice Answer badge.\n\nYour reputation is now 11,240. Keep it up — you are in the top 4% this month.',
    agoMs: 5 * DAY + 6 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Notifications']
  },

  // ===== RECRUITER spam / borderline =====
  {
    id: 'eng-49',
    thread: 'eng-t-49',
    fromName: 'Tyler from HyperGrowth',
    fromEmail: 'tyler@hypergrowthstaffing.biz',
    subject: 'ROCKSTAR ENGINEERS WANTED — equity only, ground floor!!!',
    snippet: 'Once in a lifetime opportunity, moving fast',
    body: 'Hey rockstar,\n\nI represent a STEALTH startup that is going to be HUGE (think the next unicorn). We need 10x ninja engineers NOW.\n\nComp is equity-only for the first 18 months but the upside is UNLIMITED. We move fast and break things. Are you a hustler? Reply ASAP, slots filling fast!!!\n\nTyler',
    agoMs: 8 * DAY + 5 * HOUR,
    isRead: true,
    folder: 'spam',
    labels: ['Personal'],
    unsubscribe: {
      httpUrl: 'https://hypergrowthstaffing.biz/optout',
      oneClick: false
    }
  },
  {
    id: 'eng-50',
    thread: 'eng-t-50',
    fromName: 'Crypto Careers Daily',
    fromEmail: 'jobs@web3careerhub.io',
    subject: 'Web3 jobs paying 0.5 BTC/month — apply with one click',
    snippet: 'Remote, no KYC, get paid in crypto',
    body: 'Top web3 roles this week, all remote, all paying in crypto:\n\n• Solidity dev — 0.5 BTC/mo\n• Smart contract auditor — flexible\n• DeFi protocol engineer — token allocation\n\nNo resume needed, just connect your wallet to apply. Spots are limited.',
    agoMs: 9 * DAY + 3 * HOUR,
    isRead: true,
    folder: 'spam',
    labels: ['Personal'],
    unsubscribe: {
      httpUrl: 'https://web3careerhub.io/unsubscribe',
      oneClick: true
    }
  },
  {
    id: 'eng-51',
    thread: 'eng-t-51',
    fromName: 'Nadia from TechScout',
    fromEmail: 'nadia@techscoutpartners.com',
    subject: 'Backend role at a healthtech startup — worth a quick look?',
    snippet: 'Saw your Go and Postgres background, well-funded team',
    body: 'Hi Sam,\n\nNadia from TechScout. I am working with a Series B healthtech company building patient-billing infrastructure. Your Go and Postgres background lines up almost exactly with what they need.\n\nWell-funded, 30-person eng org, hybrid in SF. Base in the $230-260k range.\n\nWorth a 10-minute call? Totally fine if not — I will not chase.\n\nNadia',
    agoMs: 7 * DAY + 8 * HOUR,
    isRead: true,
    folder: 'inbox',
    labels: ['Personal']
  },

  // ===== ARCHIVE =====
  {
    id: 'eng-52',
    thread: 'eng-t-52',
    fromName: 'Helix IT',
    fromEmail: 'helpdesk@helixlabs.com',
    subject: 'Ticket IT-9921 received: laptop hardware issue',
    snippet: 'We have logged your ticket and will respond shortly',
    body: 'Hi Sam,\n\nWe have received ticket IT-9921 regarding a laptop battery issue. A technician will follow up within two business days to arrange a replacement or repair.\n\nReference: IT-9921. Reply to this email to add details.\n\nHelix IT',
    agoMs: 8 * DAY + 2 * HOUR,
    isRead: true,
    folder: 'archive',
    labels: ['Personal']
  },
  {
    id: 'eng-53',
    thread: 'eng-t-53',
    fromName: 'Sentry',
    fromEmail: 'noreply@sentry.io',
    subject: 'Weekly error digest: billing-svc down 62% week-over-week',
    snippet: 'Good news — errors dropped after the flaky-test fix',
    body: 'Weekly digest for billing-svc.\n\nTotal errors: 1,204 (down 62% WoW)\nNew issues: 3\nResolved: 9\nTop issue: RedisConnectionError (now resolved after the pool fix)\n\nNice downward trend. Full breakdown in the dashboard.',
    agoMs: 7 * DAY + 12 * HOUR,
    isRead: true,
    folder: 'archive',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-54',
    thread: 'eng-t-54',
    fromName: 'Raj Patel',
    fromEmail: 'raj.patel@helixlabs.com',
    subject: 'old thread: notes from the refunds kickoff',
    snippet: 'Archiving these notes for reference later',
    body: 'Sam — parking the refunds kickoff notes here so we have them.\n\nKey decisions: partial refunds first, full refunds reuse the same endpoint, audit log is a fast-follow. We flagged the audit-log risk even then, so it is not a surprise it is the thing slipping now.\n\nNo action, just keeping the paper trail.\n\nRaj',
    agoMs: 10 * DAY + 4 * HOUR,
    isRead: true,
    folder: 'archive',
    labels: ['Engineering']
  },

  // ===== a couple more for variety / older =====
  {
    id: 'eng-55',
    thread: 'eng-t-55',
    fromName: 'PagerDuty',
    fromEmail: 'noreply@pagerduty.com',
    subject: 'You are on-call starting Monday — billing rotation',
    snippet: 'Your shift runs Mon–Sun, override link inside',
    body: 'Reminder: you are the primary responder on the Billing On-Call rotation starting Monday 9am, through the following Sunday.\n\nMake sure the PagerDuty app has notifications enabled and your phone number is current. If you need an override for any day, request it at least 48h ahead.\n\nRunbook and escalation policy are linked in the schedule.',
    agoMs: 1 * DAY + 22 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  },
  {
    id: 'eng-56',
    thread: 'eng-t-56',
    fromName: 'Notion',
    fromEmail: 'team@makenotion.com',
    subject: 'Your team mentioned you in "INC-4471 Postmortem (draft)"',
    snippet: 'Jordan Park assigned you the root-cause section',
    body: 'Jordan Park mentioned you in the doc "INC-4471 Postmortem (draft)" and assigned you the Root Cause and Action Items sections.\n\n"@Sam Chen can you fill these in before Thursday? You have the most context on the pool leak."\n\nOpen the doc to respond.',
    agoMs: 4 * DAY + 18 * HOUR,
    isRead: false,
    folder: 'inbox',
    labels: ['Engineering', 'Notifications']
  }
]
