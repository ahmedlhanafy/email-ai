# Lumen competitive feature and settings audit

**Research date:** July 25, 2026
**Product snapshot:** current working tree on top of `346f676`
**Scope:** Gmail, Outlook, Apple Mail, Superhuman Mail, Spark, Shortwave, Proton Mail, and HEY
**Purpose:** identify missing product features and missing user-facing configuration. This is research and prioritization only; it does not prescribe an implementation architecture.

## Executive summary

Lumen is not behind because it lacks AI. Its strongest capabilities are unusually coherent for an early email client:

- local-only embeddings and hybrid semantic/keyword retrieval;
- a dynamic, user-editable AI classification taxonomy with deterministic fallback;
- one grounded inbox snapshot shared by Brief and Catch-up;
- reply-needed detection that distinguishes an email reply from an external action;
- role-based AI routing across local Ollama and opt-in BYOK cloud models;
- an approval-gated Companion that grounds references and never silently performs mutations;
- proactive drafts, compose rewriting, reminders, snooze, and provider-synced drafts.

The largest gaps are in ordinary mail-client trust and control:

1. **Privacy defaults:** HTML email currently loads remote images automatically, which can disclose an open to tracking pixels. There is no remote-content, tracker-protection, or link-safety setting.
2. **Send confidence:** there is no undo-send delay, scheduled send, scheduled/outbox management surface, reusable snippets/templates, or vacation responder.
3. **Inbox control:** there are no real user-authored rules, saved searches/split inboxes, sender screening, block sender, or mute conversation. “New filter” currently creates a manual label, not a rule.
4. **Settings depth:** Lumen exposes only a small subset of account, compose, inbox, notification, privacy, accessibility, sync/storage, and AI controls expected in a primary email client.
5. **Surface completeness:** several implemented capabilities are not reachable in the current main UI or are only reachable indirectly: the paginated search view, dedicated grounded Q&A stream, Catch-up service, and per-thread decomposition.
6. **Ecosystem:** calendar/free-busy, contacts, tasks, team/shared-inbox workflows, generic IMAP/SMTP, mobile/web clients, and cross-device preference sync are absent.

The recommended sequence is therefore:

- **Now:** privacy controls, undo/scheduled send, rules/block/mute, surface the already-built retrieval/summarization features, and add essential notification/account/send settings.
- **Next:** configurable split inboxes, thread-level AI understanding, learned voice and saved prompts/snippets, calendar/task integration, granular AI/data controls, and broader provider support.
- **Later:** shared inbox/team collaboration, mobile/web, advanced enterprise administration, and optional secure-mail features.

Lumen should not imitate every competitor. Read tracking conflicts with its local-first privacy posture; fully automatic agent sends conflict with its approval boundary; and a cloud-first collaboration layer would weaken its architectural advantage. The target should be **a trustworthy primary mail client with a grounded local-first AI layer**, not a checklist clone.

## Master prioritized backlog

This is the recommended **ordinal order**, not just a set of broad priority buckets. A lower-ranked item should move ahead only when it is a prerequisite for an earlier item, is substantially cheaper than expected, or new customer evidence changes the target market.

### Prioritization criteria

The ordering weighs:

1. **Trust and safety:** can the omission expose private activity, send something unexpectedly, lose work, or conceal failure?
2. **Primary-client readiness:** would a normal Google/Microsoft user refuse to replace their current client without it?
3. **Frequency and reach:** how often and how broadly does the capability affect everyday use?
4. **Existing leverage:** can Lumen expose or extend code that already exists instead of creating a new subsystem?
5. **Strategic fit:** does it reinforce local-first, grounded, calm, reviewable AI?
6. **Dependency and scope risk:** does it require new server identity, collaboration, cross-device sync, or security infrastructure?

No setting should ship as a disconnected preference. Each setting below belongs with the behavior it controls, its safe default, failure state, and relevant migration.

### Ranked product initiatives

| Rank | Initiative | Lane | Why it has this position | Configuration that ships with it |
|---:|---|---|---|---|
| **1** | Privacy-safe remote content and links | **P0 — first** | Email opens currently make remote requests automatically. This is the clearest contradiction in a local-first privacy product and affects every HTML message. | Remote images: never/ask/known senders/always; one-time load; sender/domain allow list; tracker protection; destination confirmation; tracking-link cleanup. |
| **2** | Delivery safety: undo send and visible send state | **P0 — first** | An accidental or ambiguously failed send is a high-trust failure. The existing outbox architecture provides leverage, but the user needs a durable delayed/queued/sent/failed truth surface. | Undo delay; send shortcut; confirmation options; Outbox visibility; retry/cancel; failure detail; restart behavior. |
| **3** | Scheduled send | **P0 — first** | Universal benchmark feature and a natural extension of the durable queue required by rank 2. It should follow—not precede—reliable queued-send state. | Presets; custom date/time; timezone; edit/cancel; default scheduling choices; Scheduled mailbox. |
| **4** | Real rules plus sender block/allow and mute | **P0 — first** | Users need deterministic inbox ownership even when AI is unavailable. It also resolves the misleading current “New filter” behavior. | Ordered enable/disable rules; conditions/actions; apply to existing mail; sender/domain block and allow lists; mute; “always do this.” |
| **5** | Sync, account-health, and recovery surface | **P0 — first** | Lumen's sync engine is capable but operational uncertainty is mostly invisible. A primary client must explain whether each account and mutation is current, queued, offline, or broken. | Last success; per-account progress/error; retry/pause; permission status; queued/failed write count; offline/cache status. |
| **6** | Surface the existing retrieval and understanding stack | **P0 — first** | Highest leverage-to-effort opportunity: full search, grounded Q&A, Catch-up, and decomposition substantially exist but are unreachable, indirect, or split across competing product stories. | Search scope/syntax help; exact vs semantic mode if needed; one Q&A entry; direct thread summary; Catch-up window/account scope. |
| **7** | Identity and deterministic compose productivity | **P0 — first** | AI drafting does not replace basic control over who is sending, standard text, signatures, and safe compose warnings. | Default account; From/alias picker; multiple named rich signatures; new/reply defaults; snippets/templates; auto-Cc/Bcc; missing attachment/subject warnings. |
| **8** | Granular notifications and thread-linked reminders | **P0 — first** | The current global toggle and one quiet-hours window are too coarse for multi-account, AI-prioritized mail. Noise will cause users to disable notifications entirely. | Per account/sender/label/priority/type; preview/sound/badge; weekday schedules; snooze-return/reminder/sync-error toggles; test action. |
| **9** | Explicit AI data, consent, and fallback controls | **P0 — first** | BYOK is opt-in, but users cannot see or control which features/accounts may send which context to cloud providers. Trust needs a user-facing policy, not only safe internal architecture. | Per-feature and per-account AI toggles; local-only mode; data-sent explanations; fallback policy; usage/cost; index clear/rebuild; session/telemetry clearing. |
| **10** | Data, storage, backup, and account lifecycle | **P0/P1** | Local-first ownership is incomplete without storage visibility, export, cache clearing, and unambiguous local-vs-provider deletion. Less frequent than ranks 1–9, but essential before broad release. | Storage use; mail/attachment retention; export; backup/restore; clear cache; remove local copy; remove account; factory reset; security status. |
| **11** | Saved views, split inboxes, and reversible bundles | **P1 — differentiate** | Converts Lumen's excellent taxonomy and search into a repeatable daily workflow, directly closing the most important Superhuman/Shortwave/Spark gap. Depends on trustworthy rules/search. | View query, label/category, account scope, order, hide-empty, counts, grouping/bundling, default batch action, startup view. |
| **12** | AI corrections and priority instructions | **P1 — differentiate** | Users need to teach the system what matters without rewriting label descriptions or hoping opaque model behavior improves. Feedback can become explicit, auditable preferences. | Wrong-category/reply-needed correction; important people/domains/topics; low-priority exclusions; correction history; reset; per-account scope. |
| **13** | Personal writing system | **P1 — differentiate** | Learned voice, saved prompts, and audience profiles are the largest AI-writing gap versus Superhuman/Shortwave/Spark. Deterministic snippets from rank 7 should land first. | Opt-in learn-from-sent; visible/resettable traits; per-audience voice; tone/length/language; saved prompts; editable memories; account exclusions. |
| **14** | Calendar and linked task workflows | **P1 — differentiate** | The most common adjacent workflow in every work-focused benchmark. It makes extracted dates, asks, and Companion proposals actionable without weakening approval boundaries. | Connected/default calendar; work hours/timezone; meeting length/provider; event/task destination; default reminders; conflict handling. |
| **15** | Attachment intelligence and file surface | **P1 — differentiate** | Users increasingly expect preview, attachment search, and AI understanding. Local extraction fits Lumen well but introduces file-safety, storage, and cloud-consent requirements. | Preview/open policy; local extraction toggle; indexed types and size limits; attachment retention; AI cloud permission; safe-open warnings. |
| **16** | Generic IMAP/SMTP and provider capability negotiation | **P1 — broaden** | Important if Lumen wants to be a universal client, but Google/Microsoft coverage is enough to validate the individual-product core first. Provider divergence adds substantial support risk. | Server/auth settings; preset providers; capability matrix; per-account sync/cache; Sent/Drafts mapping; connection diagnostics. |
| **17** | Layout, accessibility, language, and shortcut customization | **P1 — broaden** | Necessary for a mature daily driver and relatively independent, but it should follow trust and core workflow controls. Accessibility defects themselves remain higher priority than customization. | Scale/text size; density; pane layout; contrast/reduced motion; fonts; shortcut mapping; app/AI language; date/time/week-start formats. |
| **18** | Mobile/web and cross-device preference sync | **P2 — expansion** | Required to become the only client, but it forces a deliberate cross-device local-first architecture for indexes, queues, sessions, settings, and notifications. | Device/session list; sync categories; offline storage; notification ownership; remote sign-out; conflict/data-retention policy. |
| **19** | Shared inboxes, assignment, comments, and shared drafts | **P2 — expansion** | High business value but introduces organization identity, authorization, collaboration servers, audit history, and send collision problems. Validate the team segment first. | Members/roles; send-as rights; assignment/deadlines; approval policy; notifications; retention; audit log; organization AI policy. |
| **20** | Advanced secure-mail strategy | **P2 — segment bet** | S/MIME, PGP, encrypted external messages, database locking, and domain/alias administration matter deeply to a narrower segment and should be designed coherently. | Key/certificate management; encryption defaults; expiry; recovery; database/app lock; domain and alias policy. |
| **21** | General integrations and extension platform | **P2 — last** | Broad integrations create an open-ended permission and prompt-injection surface. Calendar/tasks can prove the model before exposing arbitrary tools. | Connection scopes; per-tool approval; default destinations; revoke; activity history; data-access explanations; admin policy. |

### Product initiatives grouped by category

The categories answer **what area of the product owns the work**. The rank still answers **what should happen first**, and the P0/P1/P2 lane answers **how close it is to the core release path**.

| Product category | Ranked initiatives | Category objective | Delivery shape |
|---|---|---|---|
| **Trust, privacy, data, and operational reliability** | **1** Remote content and links; **5** Sync/account health; **9** AI consent/fallback; **10** Data/storage/lifecycle | Make it clear what leaves the device, what succeeded, what is stored, and how users recover or remove it. | Ranks 1 and 5 are immediate P0. AI/data governance follows in the same core-readiness program. |
| **Sending, identity, and compose** | **2** Undo and send state; **3** Scheduled send; **7** Identity and compose productivity | Make every outbound message intentional, attributable to the correct identity, reviewable, and recoverable. | Build one durable send-state foundation, then schedule on it; add identities/signatures/snippets next. |
| **Inbox organization and attention** | **4** Rules/block/allow/mute; **8** Notifications/reminders; **11** Saved views/splits/bundles | Give users deterministic control over what enters their attention and when. | Rules and sender controls first; notification policy next; configurable views after search/rules are reliable. |
| **Search and AI intelligence** | **6** Surface retrieval/understanding; **12** Corrections/priority instructions; **13** Personal writing; **15** Attachment intelligence | Turn grounded local understanding into visible, teachable, reusable assistance. | Expose existing capability first, then add feedback/personalization, then expand the indexed corpus to attachments. |
| **Calendar, providers, and external ecosystem** | **14** Calendar/tasks; **16** Generic IMAP/SMTP; **21** Integrations/extensions | Extend Lumen beyond Google/Microsoft email without making the core dependent on a broad cloud platform. | Calendar/tasks are the narrow proving ground; provider breadth follows product validation; general extensions remain last. |
| **Experience and accessibility** | **17** Layout/accessibility/language/shortcuts | Make intensive daily use comfortable across abilities, languages, display needs, and working styles. | Fix accessibility defects continuously; add broad customization after core trust/workflow controls. |
| **Platform and collaboration** | **18** Mobile/web/cross-device sync; **19** Shared inbox/team collaboration | Decide whether Lumen expands primarily across a person's devices or across an organization. | Treat these as separate strategic programs; both require identity and synchronization beyond the current local desktop model. |
| **Advanced secure mail** | **20** Secure-mail strategy | Serve privacy/regulatory segments with a coherent cryptographic and device-security model. | Segment bet after practical tracker/link/data protection; do not ship isolated encryption checkboxes without lifecycle/recovery design. |

#### Category dependency map

```text
Trust/privacy/reliability ─┬─> Sending/identity/compose
                           ├─> Inbox organization/attention
                           └─> Search and AI intelligence

Sending + Inbox + AI foundations ─> Calendar/providers/ecosystem
                                 └─> Experience/accessibility maturity

Validated individual product ─────> Mobile/web OR Team collaboration
Validated privacy segment ─────────> Advanced secure mail
```

### Settings delivery order

If settings work is planned separately, use this order. The settings should still release with their corresponding capability rather than as inert UI.

| Settings rank | Area | Product dependency |
|---:|---|---|
| **1** | Privacy and remote content | Ranked initiative 1 |
| **2** | Undo, queue, and send-confirmation behavior | Initiative 2 |
| **3** | Schedule-send presets, timezone, and Scheduled mailbox | Initiative 3 |
| **4** | Rules and sender controls | Initiative 4 |
| **5** | Account health, sync, offline cache, and recovery | Initiative 5 |
| **6** | Default identity, aliases, signatures, and compose defaults | Initiative 7 |
| **7** | Notification sources, types, and schedules | Initiative 8 |
| **8** | AI consent, local-only policy, fallback, index, and usage | Initiative 9 |
| **9** | Data export, storage, backup, deletion, and security status | Initiative 10 |
| **10** | Inbox layout, saved views, splits, and bundles | Initiative 11 |
| **11** | AI priority feedback and personalization | Initiatives 12–13 |
| **12** | Calendar, task, and attachment processing | Initiatives 14–15 |
| **13** | Accessibility, language, locale, and shortcuts | Initiative 17 |
| **14** | Provider-specific advanced settings | Initiative 16 |
| **15** | Device sync, team/admin, secure mail, and integrations | Initiatives 18–21 |

### Settings grouped by category

| Settings category | Settings ranks | Included controls | Product owners |
|---|---|---|---|
| **Privacy, data, and AI governance** | **1**, **8**, **9** | Remote content and tracker policy; cloud/local AI consent and fallback; index controls; storage, export, backup, deletion, and security status. | Trust/privacy/data initiatives 1, 9, and 10. |
| **Sending and identity** | **2**, **3**, **6** | Undo and queue behavior; schedule-send presets/timezone; default account, aliases, signatures, compose defaults, and safety warnings. | Sending initiatives 2, 3, and 7. |
| **Inbox operations and attention** | **4**, **5**, **7**, **10** | Rules and sender policy; account/sync health; notification sources/schedules; layout, saved views, splits, and bundles. | Inbox/reliability initiatives 4, 5, 8, and 11. |
| **AI personalization** | **11** | Priority feedback, learned voice, audience profiles, saved prompts, editable memories, language, tone, and reset controls. | AI initiatives 12 and 13. |
| **Productivity and provider ecosystem** | **12**, **14** | Calendar/task/attachment processing plus generic-provider server, capability, folder, and diagnostic settings. | Ecosystem initiatives 14–16. |
| **Experience and accessibility** | **13** | Scale, type, density, pane layout, contrast, reduced motion, keyboard customization, language, and locale. | Experience initiative 17. |
| **Platform, team, security, and integration expansion** | **15** | Device sync, shared-inbox/admin policy, secure-mail keys/defaults, connected tools, scopes, revocation, and audit history. | Expansion initiatives 18–21. |

### Recommended first implementation tranche

The first tranche should stop after rank 6 unless capacity remains:

1. privacy-safe email rendering;
2. delayed undo send plus visible queue/failure state;
3. scheduled send on the same durable queue;
4. deterministic rules, sender block/allow, and mute;
5. per-account sync/outbox health and recovery;
6. reachable full search and direct grounded thread understanding.

This tranche combines the most serious trust gaps with the highest-leverage existing capabilities. Rank 7 onward should begin only after the first six behave correctly across Gmail and Microsoft, restart/offline conditions, cancellation, and provider failures.

## Method and interpretation

### Evidence rules

- Lumen capability claims were checked against current source, shared contracts, renderer surfaces, tests, and [`AGENTS.md`](../AGENTS.md). Historical planning documents were not treated as authoritative when they disagreed with current code.
- Competitor claims use first-party product pages or official help centers, linked in [Sources](#sources).
- A backend service counts as **implemented but not surfaced** if it has no reachable current renderer entry or no IPC path.
- “Missing” means no user-accessible implementation was found. It does not necessarily mean the feature should be built.
- Competitor availability can vary by plan, platform, account type, geography, and staged rollout. This audit compares capability, not pricing parity.

### Status legend

| Mark | Meaning |
|---|---|
| **Yes** | Implemented and reachable in the current product |
| **Partial** | Narrower than market baseline, indirectly surfaced, or missing important controls |
| **Backend only** | Code/service exists but has no complete current product surface |
| **No** | No implementation found |
| **Intentional constraint** | Deliberately restricted by Lumen's privacy or safety model |

## What Lumen has today

### Core mail and platform

| Area | Status | Current capability | Evidence / limitation |
|---|---|---|---|
| Accounts | **Partial** | Multiple Google and Microsoft accounts, unified/account-scoped views, OAuth reauthentication, account removal, aliases discovered from providers | Only Google and Microsoft adapters; no generic IMAP/SMTP, Yahoo, iCloud, Proton Bridge setup, or shared/delegated mailbox model. See [`provider-registry.ts`](../src/main/providers/provider-registry.ts) and [`AccountsSection.tsx`](../src/renderer/src/components/settings/AccountsSection.tsx). |
| Local storage and offline access | **Yes** | SQLite-owned main process, local FTS/embeddings, cached mail, provider-synced drafts | No user storage manager, offline retention policy, database encryption control, import/export, or backup/restore surface. |
| Sync | **Yes** | Backfill, incremental delta, push/poll signals, retry behavior, Gmail and Graph writes, outbox engine | User cannot configure per-account history, cadence, bandwidth/battery behavior, attachment caching, or diagnose/retry a visible outbox. The `syncSince` field exists but is not exposed in current Settings. |
| Mailbox navigation | **Yes** | Inbox, Sent, Drafts, Archive, Trash, Spam, Snoozed, provider folders, labels | No pinned/favorite folders, custom ordering, saved searches, unified-inbox membership toggle, or per-account folder mapping. |
| Reading | **Partial** | Thread view, sanitized/sandboxed HTML, quoted-text collapse, labels, attachments, star, archive, snooze, move, spam, trash | Remote images load by default; attachment interaction is download-oriented; no print, attachment gallery/preview, translate, mute, block, or phishing/link warnings. See [`EmailBody.tsx`](../src/renderer/src/components/EmailBody.tsx). |
| Triage | **Yes** | Single and bulk archive/trash/read/move, star, snooze, spam, keyboard navigation, undo tokens for several mutations | No pin/priority flag, mute, sender block, sender-level bulk policy, or editable row/swipe actions. |
| Compose | **Partial** | New/reply/reply-all/forward, To/Cc/Bcc, rich text, attachments, contact suggestions, autosaved provider drafts, separate-window composer, signatures | No scheduled send, undo send, templates/snippets, From/alias picker, vacation responder, spelling/grammar controls, default formatting, auto-Cc/Bcc, or large-file workflow. |
| Notifications and reminders | **Partial** | OS notifications, quiet hours, snooze returns, deduplicated stale-action nudges, standalone reminders | No per-account/sender/label/priority rules, message preview/sound/badge controls, weekday schedules, notification-type toggles, or thread-linked reminder creation from the reading pane. |
| Desktop integration | **Partial** | macOS menu, tray, Dock badge, `mailto:` handler, OS notifications, update plumbing | macOS is the only packaged target described as shipping; Intel packaging is aspirational until native dependencies are built per architecture; updater feed is still a placeholder. No mobile/web clients. See [`electron-builder.yml`](../electron-builder.yml). |

### Search, understanding, and AI

| Area | Status | Current capability | Evidence / limitation |
|---|---|---|---|
| Local embeddings | **Yes** | `bge-small-en-v1.5` stays on device with deterministic hash fallback | Model/dimension are read-only in Settings; no user index scope, rebuild, storage, or health controls. |
| Hybrid search | **Partial** | FTS5 + local vector retrieval with reciprocal-rank fusion; structured `from`, `to`, `subject`, `label`, folder, unread, starred, attachment, before, and after filters | Command palette shows only six inline results. The richer paginated search state/view exists, but no current entry calls its initial `runSearch`. Search syntax/help, saved searches, and attachment-content indexing are absent. See [`query-parser.ts`](../src/main/search/query-parser.ts) and [`CommandPalette.tsx`](../src/renderer/src/components/CommandPalette.tsx). |
| Grounded mailbox Q&A | **Backend only** | Dedicated streaming retrieve-answer-verify path with real-message citations and honest no-evidence handling | The current main UI does not render the legacy `chat` slice. Current command-palette “Ask” routes to Companion instead. This caveat is explicitly recorded in [`AGENTS.md`](../AGENTS.md). |
| AI categories | **Yes** | One dynamic category per eligible message; built-ins plus fixed Other; add/edit/recolor/delete/reclassify; manual labels protected; deterministic fallback | No feedback loop such as “always classify this sender as…,” confidence/reason display, per-account taxonomy, or rule actions tied to a category. |
| Brief | **Yes** | Deterministic grounded snapshot with pulse/counts/actions and optional Utility-model editorial projection; background refresh stays local-only | No user controls for Brief window, item limits, priority instructions, schedule, included labels/accounts, or automatic delivery. |
| Catch-up | **Backend only** | Cost-free rolling-window projection over the same grounded snapshot | Service is composed in main, but no current IPC contract or renderer entry exposes it. See [`catchup-service.ts`](../src/main/catchup/catchup-service.ts). |
| Thread decomposition | **Partial** | TL;DR, key points, asks, deadlines, and suggested reply with schema validation and suppression on failure | Reachable only for citations surfaced inside a Companion answer, not as a normal action on every open thread. No deterministic fallback. |
| Reply-needed detection | **Yes** | Small-role classifier plus deterministic cues; avoids drafting acknowledgements for receipts, forms, refunds, shipment notices, and other external-action mail | User can only toggle automatic suggestions globally; no per-account/per-label policy or correction/training affordance. |
| Smart Reply and proactive drafts | **Yes** | Grounded streaming reply with steering; editable inline proactive draft; never auto-sends | No multiple reply choices, response length/tone presets, language selection, or style learned from sent mail. |
| Compose assistance | **Yes** | Generate, improve, shorten, formalize, make friendly, and fix grammar | No translation, predictive autocomplete, coaching/critique, audience-specific styles, or reusable saved instructions. |
| Companion agent | **Yes** | Search/read/Brief/draft tools; archive/snooze/label/move/trash/send proposals; explicit approval suspension; grounded interactive blocks; persistent sessions; triage and unsubscribe delegation | Requires a cloud tool-using model; no calendar, contacts, task, attachment-content, web, CRM, or document tools. No recurring automations or user-defined skills. |
| Model routing | **Yes** | Independent Companion, Writing, and Utility roles across Anthropic/OpenAI and Ollama where supported; BYOK keys are write-only and stored locally | No per-feature on/off switches, fallback-policy control, budgets/rate limits, end-user usage meter, retention disclosure per provider, or one-click local model installation. |

### Privacy and safety

| Area | Status | Current capability | Gap |
|---|---|---|---|
| Embedding privacy | **Yes** | Embeddings and corpus stay on device | Preserve as a non-negotiable differentiator. |
| Cloud AI consent | **Partial** | Cloud is opt-in through locally stored BYOK credentials; roles are explicitly routed | Settings do not explain exactly which content each feature sends, how much context is selected, provider retention implications, or allow per-feature/per-account consent. |
| Secret storage | **Yes** | OS-backed Electron `safeStorage`; renderer receives key-presence booleans only | In environments without an OS keyring, the development fallback is plaintext-on-disk; there is no user-visible security-status warning. See [`secret-store.ts`](../src/main/core/secret-store.ts). |
| Untrusted email handling | **Yes** | Prompt safety helpers, schema validation, grounded IDs/URLs/actions, sandboxed HTML without scripts | Needs continuous adversarial testing, especially when tools expand. |
| Mutation safety | **Intentional constraint** | Every Companion mutation waits for explicit approval; drafts remain editable; no automatic sends | Keep this. Competitors may automate more, but silent outward action would weaken Lumen's trust model. |
| Tracking protection | **No** | Sanitization removes active content, but remote images are allowed and loaded automatically | Add an explicit privacy posture: block remote content by default or proxy/protect it, expose per-message/per-sender overrides, and explain the tradeoff. |
| Link safety | **Partial** | External opening is scheme-restricted to HTTP(S)/mailto and agent CTAs are grounded | No visible destination confirmation, homograph warning, suspicious-domain detection, redirect unwrapping, or tracking-parameter cleanup. |
| Mail encryption | **No** | Provider TLS and OS-protected OAuth secrets | No S/MIME, PGP, password-protected messages, or app-level encrypted mail database. These may be later/segment-specific rather than launch blockers. |

## Competitor benchmark

### What each product establishes as the market expectation

| Product | What it establishes | Implication for Lumen |
|---|---|---|
| **Gmail** | Broad baseline: categories, advanced search/filters, labels, Smart Compose/Reply, nudges, schedule send, undo send, templates, confidential mode, delegation, offline web access, integrations with Calendar/Tasks/Meet | Lumen needs send confidence, rules, deeper preferences, and ecosystem hooks to qualify as a daily-driver replacement. |
| **Outlook** | Rules and Sweep, Focused/Prioritized inbox, categories/flags, automatic replies, shared/delegated mail, integrated calendar/contacts/tasks, and Copilot summarize/draft/coach/triage | Lumen's agent safety is stronger, but Outlook is much broader in work orchestration, account policy, and enterprise settings. |
| **Apple Mail** | Native multi-provider baseline, Smart Mailboxes and rules, Send Later, Remind Me/Follow Up, system integrations, Mail Privacy Protection, Hide My Email, S/MIME, aliases, extensions, and customization | The most important lesson is privacy-by-default plus mature OS-native settings, not copying Apple Intelligence. |
| **Superhuman Mail** | Keyboard-first speed, Split Inbox, snippets, reminder/follow-up workflows, read status, send timing, AI auto-label/archive/remind/draft/summarize, Ask AI, and calendar/team features | Lumen competes well on grounding and Brief, but lacks workflow personalization, reusable writing assets, and calendar/follow-up depth. Read tracking should not be copied by default. |
| **Spark** | Multiple inbox modes, Priority, Gatekeeper sender screening, customizable batch card actions, AI across mail/attachments/calendar/meetings, shared inboxes, assignments, deadlines, private comments, and shared drafts | Lumen needs configurable inbox modes and sender control before team collaboration. Spark also shows the settings depth expected across desktop and mobile. |
| **Shortwave** | Search-backed Splits, bundles and delivery schedules, AI filters with actions, highly granular notifications, todos/notes, AI memories, saved prompts, learned writing style, calendar actions, and team comments/assignments | This is the closest feature benchmark for Lumen's AI-first direction. Lumen is safer/local-first; Shortwave is ahead in customization, automation, integrations, and surfacing. |
| **Proton Mail** | End-to-end/zero-access security, password-protected and expiring messages, aliases/custom domains, tracker protection, link confirmation, encrypted search, filters/Sieve, import/export, and Bridge | Lumen should first add practical tracking/link/data controls. Full secure-mail infrastructure is a separate strategic bet. |
| **HEY** | Sender screening, sender-level routing into Imbox/Feed/Paper Trail, Reply Later + Focus & Reply, attachment library, and aggressive tracker protection | HEY demonstrates that a few opinionated workflow primitives can be more valuable than dozens of generic settings. Lumen's AI labels could become an equally clear workflow if users can train routing and act in batches. |

### Capability matrix

This matrix is deliberately high level. “Partial” includes products where availability is plan/platform dependent.

| Capability | Lumen | Gmail | Outlook | Apple Mail | Superhuman | Spark | Shortwave | Proton | HEY |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Multi-account / unified inbox | Yes | Partial | Yes | Yes | Yes | Yes | Gmail-centric | No | No |
| Generic IMAP/SMTP | No | No | Yes | Yes | No | Yes | Partial | Bridge | No |
| Offline desktop cache | Yes | Partial | Yes | Yes | Yes | Yes | Partial | Yes | Partial |
| Schedule send | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Undo send | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Snooze / remind on a thread | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Reply Later |
| Rules / filters with actions | No | Yes | Yes | Yes | Yes | Partial | Yes, incl. AI | Yes | Sender routing |
| Configurable split/focused inbox | Partial | Yes | Yes | Categories | Yes | Yes | Yes | No | Fixed destinations |
| Sender screening / block / mute | No | Block/mute | Block/ignore | Block | Unwanted mail tools | Gatekeeper | Yes | Block | Screener |
| Templates / snippets | No | Yes | Yes | Partial | Yes | Yes | AI snippets | Partial | Partial |
| Vacation / out-of-office | No | Yes | Yes | Provider dependent | Yes | Provider dependent | Provider dependent | Yes | Yes |
| Calendar/free-busy integration | `.ics` handoff only | Yes | Yes | Yes | Yes | Yes | Yes | Proton Calendar | No |
| Shared inbox / assignment / comments | No | Delegation | Yes | No | Yes | Yes | Yes | Business/admin | Workflows differ |
| Tracker protection | No | Partial/proxying | Partial | Strong | Read tracking is a feature | Privacy controls vary | No headline feature | Strong | Strong |
| Thread summary | Partial surface | Yes | Yes | Yes | Yes | Yes | Yes | Limited | Yes |
| Mailbox Q&A | Partial surface | Gemini | Copilot | Limited | Ask AI | AI Assistant | AI Assistant | No | No |
| AI categories / priorities | Strong | Yes | Yes | Categories | Yes | Yes | AI filters | No | Manual routing |
| AI drafting / rewriting | Strong | Yes | Yes | Writing Tools | Yes | Yes | Yes | Limited | No |
| Learned writing style | Manual prompt only | Personalization | Organizational context | System Writing Tools | Yes | Yes | Yes | No | No |
| Approval-gated multi-step agent | Strong | Partial | Partial | No | Partial | Partial | Partial | No | No |
| Local-only embeddings | Yes | No | No | Device features vary | No | Not documented as local-only | No | Encrypted index | No |

## Missing product features

### Priority 0 — required for trust and daily-driver credibility

#### 1. Remote-content and tracker protection

**Missing:** block remote images, load once, always allow for sender/domain, tracker-pixel detection, protected/proxied image loading, link destination confirmation, and tracking-link cleanup.

**Why first:** opening ordinary email should not silently reveal activity. Apple Mail, Proton, and HEY make this a visible product promise. Lumen's current sandbox prevents scripts but does not prevent tracking requests.

**Product decision:** choose one explicit default:

- privacy-first: block remote content until requested;
- protected rendering: fetch through a privacy-preserving proxy/cache; or
- compatibility-first: load automatically but warn clearly and allow a global opt-out.

For a local-first product, the first option is the most internally consistent unless a trustworthy proxy service becomes part of the architecture.

#### 2. Undo send and scheduled send

**Missing:** configurable undo window, delay queue, schedule date/time/timezone, edit/cancel scheduled mail, and a Scheduled/Outbox mailbox.

**Why first:** every benchmark product provides one or both, and most provide both. These are trust features, not power-user luxuries.

**Product requirement:** scheduled and delayed messages must survive restart, show their true state, allow cancellation, and never be described as sent until the provider confirms success.

#### 3. Real rules, sender controls, and mute

**Missing:** conditions, ordered actions, enable/disable, apply-to-existing, sender/domain block and allow lists, mute conversation, and “always do this for sender.”

**Why first:** AI categories help users understand mail but do not let them control delivery or automate deterministic organization. Gmail/Outlook/Apple/Proton rules and HEY/Spark/Shortwave sender controls establish this as core inbox ownership.

**Important correction:** rename or redesign “+ New filter.” It currently creates a manual label and can mislead users into expecting automation.

#### 4. Surface already-implemented search and understanding

**Missing product surfaces:**

- a reachable full/paginated search results page with visible structured filters;
- a rendered grounded Q&A answer with citations, or a formal retirement of the legacy Q&A path in favor of Companion;
- direct “Summarize / break down” on any open thread;
- a Catch-up entry or removal of the unused service from the product story.

**Why first:** this is the shortest path to more user value. It also prevents internal documentation and user expectations from drifting away from what the app actually exposes.

#### 5. Visible sync/outbox reliability

**Missing:** last sync time, per-account progress/error detail, retry-now, paused/offline state, queued write count, failed outbox item details, and a safe retry/discard flow.

**Why first:** the engine is sophisticated, but a primary email client must make uncertainty legible. A local row update is not enough evidence that the provider accepted a send or mutation.

#### 6. Core compose productivity

**Missing:** reusable snippets/templates, alias/From picker, multiple/rich signatures, default signature per context, spelling/grammar settings, send shortcut preference, missing-attachment warning, and empty-subject confirmation.

**Why first:** Lumen's AI writer is useful, but users still need deterministic, reviewable writing tools that work without a model.

### Priority 1 — strongest next differentiation

#### 7. Saved views, split inboxes, and bundles

Build views from structured search, labels, sender/domain, unread/state, and AI category. Allow ordering, hide-empty behavior, account scope, counts, and a defined batch action. Bundles should be optional and reversible.

This is where Lumen can turn its taxonomy into workflow rather than decoration: “Needs me,” “Waiting,” “Newsletters,” and user-created views could be first-class without copying Gmail tabs or Superhuman Splits exactly.

#### 8. Better thread understanding in the reading flow

Surface grounded TL;DR, asks, deadlines, commitments, and suggested next steps beside the thread. Include an honest unavailable state, citations/anchors to messages, cancellation, and no fabricated fallback. Allow extracted dates/actions to become a reminder or calendar proposal.

#### 9. Personal writing system

Add reusable snippets, saved AI prompts, per-audience voice profiles, and opt-in learning from sent mail. A learned style should be inspectable and resettable; a manual Writer prompt remains useful for explicit policy.

Do not silently train on the user's mailbox. The product should show what examples or traits are being used and allow per-account exclusion.

#### 10. AI preference, feedback, and automation controls

Missing capabilities:

- “wrong category” and “this did/did not need a reply” corrections;
- priority instructions such as people, domains, topics, and low-priority exclusions;
- saved Companion prompts/memories with an editable source of truth;
- category-to-action rules such as skip inbox, notify, or add to a saved view;
- recurring Brief/Catch-up schedules;
- clear approval policy for batch actions.

Feedback should update deterministic preferences or an auditable rule, not disappear into an opaque model-training promise.

#### 11. Calendar, contacts, and tasks

Move beyond opening `.ics` files:

- RSVP and event detail;
- availability/free-busy and proposed times;
- create/update event proposals with confirmation;
- contact detail/history and editable contacts;
- convert an email ask into a linked task/reminder;
- meeting-link and timezone preferences.

Calendar is the most common expansion of email AI across Outlook, Gmail, Superhuman, Spark, and Shortwave.

#### 12. Broader provider support

Add generic IMAP/SMTP and clear capability negotiation for providers that cannot support every write, push, draft, or label behavior. Candidate presets include iCloud, Yahoo, Fastmail, and Proton Bridge.

Do not claim uniform parity. Provider-specific limitations should be visible before connection and in account health.

#### 13. Attachment intelligence and a file surface

Missing: inline preview for common formats, attachment search by filename/type/content, attachment library, safe-open warnings, and optional local text extraction for AI/search. Attachment bytes and extracted content must remain within the same local/cloud consent rules as message bodies.

### Priority 2 — expansion bets

#### 14. Shared inboxes and delegation

Possible scope: delegated accounts, assignment/ownership, due dates, internal comments, shared drafts, role-based send permission, collision prevention, and audit history.

This is strategically large. It introduces identity, authorization, synchronization, and collaboration infrastructure that does not naturally fit a purely local single-user model. Validate demand before building it.

#### 15. Mobile/web and preference sync

Mobile is required if Lumen intends to become the user's sole client. It also changes the local-first model: cross-device search indexes, session history, settings, scheduled actions, and notifications need a deliberate sync design.

#### 16. Advanced secure mail

S/MIME, PGP, password-protected mail, expiring messages, custom-domain administration, and app/database locking are valuable for regulated and privacy-focused segments. They should be treated as a coherent secure-mail strategy, not isolated checkboxes.

#### 17. Integrations and extension platform

Potential destinations: task managers, CRM, cloud drives, knowledge bases, chat, video meeting providers, automation APIs, and user-defined agent tools. Each integration expands prompt-injection and permission risk, so use narrow scopes, grounded identifiers, explicit approval, and revocation controls.

## Missing settings and configuration

### Current settings inventory

Lumen currently exposes:

- theme: System, Light, Dark;
- open new messages in a separate window;
- auto-label cutoff date;
- auto-draft replies toggle;
- manual update check;
- add/reconnect/remove Google or Outlook accounts;
- one plain-text signature per account;
- OS notification master toggle and one daily quiet-hours range;
- Anthropic/OpenAI keys and Ollama endpoint;
- per-role model routing for Companion, Writing, and Utility;
- editable Writer prompt and backend test;
- dynamic AI-label name, description, color, delete/reclassify, and which labels appear as inbox tabs.

This is a sound foundation, but it is much narrower than the settings surface of a daily-driver email client.

### Recommended settings backlog

| Settings area | Missing controls | Priority |
|---|---|---:|
| **Privacy and remote content** | Load remote images: never / ask / known senders / always; per-sender allow list; tracker-pixel protection; protected image proxy if offered; link confirmation; strip tracking parameters; suspicious-domain warnings | **P0** |
| **Undo and send behavior** | Undo-send delay; schedule-send defaults/timezone; send shortcut; send confirmation; missing attachment/subject warnings; reply vs reply-all default; close-after-send behavior | **P0** |
| **Default account and identity** | Default sending account; From/alias choice; display name; per-account color/icon; unified-inbox inclusion; default reply identity; multiple named signatures; separate new/reply signatures | **P0** |
| **Sync and account health** | User-facing sync history range; per-account refresh; last successful sync; pause/resume; retry; offline mode; cache/attachment policy; storage use; failed outbox queue; capability/permission status | **P0** |
| **Rules and sender control** | Rules list with order/enable; conditions/actions; apply retroactively; block/allow sender/domain; mute; always route/classify; import provider rules where possible | **P0** |
| **Notification granularity** | Toggles for new mail, high priority, reminders, snooze returns, agent completions, sync/auth failures; per-account/sender/label policies; preview/sound/badge; weekday/weekend schedules; test notification | **P0** |
| **AI data and consent** | Per-feature AI enable/disable; local-only mode; per-account cloud permission; exact data-sent explanations; provider retention links; fallback policy; index scope; clear/rebuild index; clear sessions/telemetry; usage/cost meter | **P0/P1** |
| **Inbox layout** | Reading pane position/off; list density; font/text size; snippet lines; sender/subject ordering; sort/group; conversation view; mark-read timing; startup mailbox; favorite/order folders; saved views/splits/bundles | **P1** |
| **Compose** | Default font/size; quote placement; signature selector; templates/snippets; spelling/autocorrect; auto-Cc/Bcc; format preference HTML/plain text; attachment behavior; autosave interval; draft cleanup | **P1** |
| **AI personalization** | Tone/length/language; per-audience voices; opt-in learn-from-sent; saved prompts; editable memories; priority instructions; Brief window/sections; reply-needed sensitivity; correction history/reset | **P1** |
| **Search** | Syntax help; search scope; include Spam/Trash; semantic vs exact preference; recency/ranking controls; saved searches; attachment-content indexing; rebuild/status | **P1** |
| **Calendar and tasks** | Connected calendars; default calendar; work hours/timezone; meeting duration; meeting providers/links; task destination; default reminder offsets; conflict behavior | **P1** |
| **Appearance and accessibility** | UI scale; text size; high contrast; reduced motion; dyslexia-friendly/system font option; focus visibility; custom keyboard shortcuts; shortcut enable/disable; screen-reader verbosity | **P1** |
| **Language and locale** | App language; AI response/draft language; date/time format; week start; timezone | **P1** |
| **Data management** | Export mail metadata/settings/sessions; clear local cache vs remove provider mail; account/data deletion; backup/restore; database location; encryption status; logs/diagnostics bundle; factory reset | **P1** |
| **Integrations** | Calendar, contacts, task, drive, CRM, knowledge base, and agent-tool connection management; permission scopes; last used; revoke; default app targets | **P2** |
| **Team/admin** | Shared mailbox members; roles; send-as rights; assignment policy; approval rules; retention; audit log; managed AI providers/models; organization-wide signatures/templates | **P2** |

### Settings information architecture

The current five-tab dialog will become difficult to scan as controls expand. A durable structure would be:

1. **General** — startup, behavior, language, updates.
2. **Appearance & accessibility** — theme, density, type, motion, reading pane, shortcuts.
3. **Accounts & identities** — providers, default account, aliases, signatures, sync health.
4. **Inbox & rules** — splits/views, filters, sender controls, read behavior.
5. **Compose & send** — undo, scheduling, formatting, snippets, signatures, warnings.
6. **Notifications** — types, sources, schedules, sounds/badges.
7. **AI & personalization** — feature toggles, routing, models, Writer voice, memories/prompts, priority instructions.
8. **Privacy & data** — remote content, cloud consent, indexes, retention, export/delete, diagnostics.
9. **Integrations** — calendar/tasks/contacts and future tools.

Advanced model/provider diagnostics can be progressively disclosed. Most users should not have to understand role routing to turn on Smart Reply or Brief.

## Recommended product sequence

### Phase A — close trust gaps and expose existing value

1. Remote-content/tracker and link-safety controls.
2. Undo send, schedule send, and a visible Scheduled/Outbox surface.
3. Rules, block/allow, mute, and truthful naming for filters/labels.
4. Reachable full search, direct thread summary/decomposition, and a single clear Q&A story.
5. Sync/account health and granular notification controls.
6. Alias/identity controls, multiple signatures, and snippets/templates.

**Outcome:** Lumen can credibly replace a conventional desktop client for an individual Google/Microsoft user.

### Phase B — make Lumen's workflow distinct

1. Search-backed saved views/splits and reversible bundles.
2. Editable priority instructions and classification/reply feedback.
3. Learned voice, saved prompts, and user-visible memories.
4. Calendar/free-busy and linked email tasks/reminders.
5. Attachment preview, local extraction, and attachment search/library.
6. Generic IMAP/SMTP with explicit capability differences.

**Outcome:** Lumen is not merely at parity; it becomes a calmer, safer alternative to Shortwave/Superhuman for users who value local grounding.

### Phase C — choose expansion market

Pick one based on validated demand:

- **Team work:** shared inbox, assignment, comments, shared drafts, admin/audit.
- **Everywhere client:** iOS/Android/web plus cross-device local-first sync.
- **Secure mail:** database/app lock, S/MIME/PGP, encrypted external mail, advanced alias/domain controls.

Trying all three simultaneously would multiply identity, storage, sync, security, and support complexity.

## Features Lumen should probably not copy

| Competitor pattern | Recommendation | Reason |
|---|---|---|
| Read receipts/open tracking | **Do not make a default feature** | Conflicts with a privacy-first position and with blocking incoming trackers. If ever offered, require explicit consent and clear recipient ethics. |
| Silent AI auto-send | **Do not build** | Violates the existing reviewable-draft and approval-suspension invariant. |
| Automatic destructive triage without review | **Avoid by default** | Rules can be explicit and auditable; model suggestions should remain reversible/approved until users create a deterministic policy. |
| Cloud-copy-the-entire-mailbox AI | **Avoid** | Weakens Lumen's strongest differentiation and increases provider/compliance exposure. Retrieve the minimum grounded context. |
| Dozens of decorative themes | **Low value** | Lumen's restrained design system is coherent; accessibility and layout controls matter more than decoration. |
| Team collaboration before core send/privacy parity | **Defer** | It creates a new service architecture before individual users can fully trust the primary client. |

## Risks and documentation findings

1. **README drift:** [`README.md`](../README.md) says Brief is unavailable without chat, while current code and [`AGENTS.md`](../AGENTS.md) specify a grounded deterministic fallback. The product story should use the latter.
2. **Search story is split:** the command palette has its own six-result query path, while the store contains a richer search view with no initial entry point.
3. **Q&A story is split:** the dedicated citation-verified stream is implemented, but the visible command-palette Ask path launches Companion.
4. **Catch-up story is backend-only:** it is architecturally sound but not a product capability until surfaced.
5. **Settings/schema mismatch:** `syncSince` is part of the safe settings contract but the current General UI exposes only `labelSince`.
6. **Remote-image comments and behavior are explicit:** the current reader intentionally loads them by default, so tracker protection is a product choice, not an accidental missing toggle.
7. **Update readiness:** update code exists, but the packaged feed URL remains a placeholder.
8. **Test breadth:** current focused tests cover several important AI/background invariants, but the repository has relatively few renderer and end-to-end tests for the breadth of user-facing mail behavior. Before future implementation, each prioritized feature should add failure/restart/provider-divergence coverage.

## Decision checklist before implementation

Before turning this audit into work, decide:

1. Is the first target **macOS Google/Microsoft individuals**, or must Lumen be a universal provider client?
2. Is remote content blocked by default, or will Lumen operate a privacy proxy?
3. Is Companion the only mailbox Q&A surface, or should the specialized citation-verified Q&A UI return?
4. Are split inboxes built from deterministic search/rules, AI categories, or both?
5. May users create persistent AI automations, and which actions always remain approval-gated?
6. Will writing-style learning inspect sent mail locally only, or may selected examples reach the configured cloud writer?
7. Which Phase C market—team, everywhere, or secure mail—best matches actual customers?

## Sources

All competitor sources below are first-party and were accessed July 25, 2026.

### Gmail

- [Differences between Outlook and Gmail — Gmail Help](https://support.google.com/mail/answer/9297879?hl=en)
- [Schedule emails to send — Gmail Help](https://support.google.com/mail/answer/9214606?co=GENIE.Platform%3DDesktop&hl=en)
- [Delegate and collaborate on email — Gmail Help](https://support.google.com/mail/answer/138350)

### Outlook

- [Frequently asked questions about Copilot in Outlook — Microsoft Support](https://support.microsoft.com/en-us/outlook/frequently-asked-questions-about-copilot-in-outlook)
- [Prioritize my inbox — Microsoft Support](https://support.microsoft.com/en-us/outlook/copilot-outlook/prioritize-my-inbox)
- [Triage Email with Microsoft 365 Copilot in Outlook — Microsoft Support](https://support.microsoft.com/en-US/Outlook/triage-email-with-microsoft-365-copilot-in-outlook)
- [Create and view Outlook rules with Microsoft 365 Copilot — Microsoft Support](https://support.microsoft.com/en-us/outlook/create-and-view-outlook-rules-with-microsoft-365-copilot)
- [Organize your inbox with Archive, Sweep, and other tools — Microsoft Support](https://support.microsoft.com/en-us/outlook/organize-your-inbox-with-archive-sweep-and-other-tools-in-outlook-on-the-web)
- [Set up out-of-office automatic replies — Microsoft Support](https://support.microsoft.com/en-us/outlook/mail/how-to-set-up-out-of-office-automatic-replies-in-outlook)

### Apple Mail

- [Mail User Guide for Mac — Apple Support](https://support.apple.com/en-ae/guide/mail/mlhlp1032/mac)
- [Protect email privacy in Mail on Mac — Apple Support](https://support.apple.com/en-ca/guide/mail/mlhlp1205/mac)
- [Use Smart Mailboxes in Mail on Mac — Apple Support](https://support.apple.com/en-ng/guide/mail/mlhlp1190/mac)
- [Use rules to manage emails you receive — Apple Support](https://support.apple.com/en-jo/guide/mail/mlhlp1017/mac)
- [Use mailboxes to organize email on iPhone or iPad — Apple Support](https://support.apple.com/en-lamr/104971)

### Superhuman Mail

- [Superhuman AI Overview — Superhuman Help Center](https://help.superhuman.com/hc/en-us/articles/46005588676237-Superhuman-AI-Overview)
- [Guides — Superhuman Help Center](https://help.superhuman.com/hc/en-us/articles/46005781623053-Guides)
- [Structure Your Inbox — Superhuman Help Center](https://help.superhuman.com/hc/en-us/articles/46005793275277-Structure-Your-Inbox)
- [From Guessing to Knowing — Superhuman Help Center](https://help.superhuman.com/hc/en-us/articles/46005847972493-From-Guessing-to-Knowing)
- [Undo — Superhuman Help Center](https://help.superhuman.com/hc/en-us/articles/46005666743309-Undo)

### Spark

- [Customize your Inbox — Spark Knowledge Base](https://sparkmailapp.com/help/manage-your-inbox/customize-your-inbox)
- [AI Assistant — Spark Knowledge Base](https://sparkmailapp.com/help/spark-ai/ai-assistant)
- [Customize the Undo Send timer — Spark Knowledge Base](https://sparkmailapp.com/help/sending-emails/customize-undo-send-timer)
- [Schedule email with Send Later — Spark](https://sparkmailapp.com/how-to-delay-sending-email)
- [Shared Inboxes — Spark Knowledge Base](https://sparkmailapp.com/help/spark-for-teams/shared-inboxes)
- [Shared Drafts — Spark Knowledge Base](https://sparkmailapp.com/help/spark-for-teams/shared-drafts-spark)

### Shortwave

- [Customize your Shortwave — Shortwave Docs](https://www.shortwave.com/docs/guides/customize-your-shortwave-settings/)
- [The Shortwave AI Assistant — Shortwave Docs](https://www.shortwave.com/docs/guides/ai-assistant/)
- [Keyboard shortcuts and commands — Shortwave Docs](https://www.shortwave.com/docs/references/shortcuts/)
- [Collaborate with your team — Shortwave Docs](https://www.shortwave.com/docs/guides/team/)
- [Security and Privacy — Shortwave Docs](https://www.shortwave.com/docs/guides/security/)

### Proton Mail

- [Proton Mail Support and feature overview](https://proton.me/support/mail)
- [Using Proton Mail](https://proton.me/support/mail/using-mail)
- [Schedule send](https://proton.me/support/schedule-email-send)
- [Undo Send](https://proton.me/support/undo-send)
- [Password-protected emails](https://proton.me/support/password-protected-emails)
- [Email addresses and aliases](https://proton.me/support/addresses-and-aliases)
- [How to use email filters](https://proton.me/support/email-inbox-filters)
- [Proton Mail Bridge](https://proton.me/mail/bridge)

### HEY

- [How HEY works](https://www.hey.com/how-it-works/)
- [The Screener](https://www.hey.com/features/the-screener/)
- [Paper Trail](https://www.hey.com/features/paper-trail/)
- [Reply Later](https://www.hey.com/features/reply-later/)
- [Undo sending](https://help.hey.com/article/820-how-do-i-undo-sending-a-message)
- [Send Later and other recent features](https://www.hey.com/new/)
- [HEY's stance on spy trackers](https://www.hey.com/spy-trackers/)
