# email-ai — Prioritized Roadmap to Prime Time

> Generated from a 9-dimension parallel audit (137 raw gaps deduped). Companion to `BUILD-PLAN.md`.

## ✅ Build status — all 9 workstreams shipped (2026-06-04)

Every workstream in §6 was implemented and committed (one commit each, `ca8d71a` baseline → `5302985`). Final state: `tsc --noEmit` clean, `npm run build` clean, headless selftest **42/42** across storage/sync/search/ai/features suites. Codebase ~7.5k → ~17.6k LOC, 63 IPC channels, migrations v1→v6.

| WS | Commit | Selftest | Highlights |
|----|--------|----------|------------|
| WS1 onboarding + container split | `9a47e4c` | 15/15 | ServiceContainer split (no more `!`), provider `signIn`, accounts add/remove + onboarding |
| WS2 reading fidelity | `cf7a0ce` | 20/20 | folder-scoped inbox, Graph all-folders + htmlToText, sanitized HTML (iframe+DOMPurify+CSP), attachments |
| WS3 compose/send/drafts/outbox | `4a6cfeb` | 23/23 | RFC822 send + reply threading, drafts (local+provider), durable outbox, echo reconciler wired |
| WS4 triage + optimistic | `00c75d2` | 24/24 | archive/trash/move/spam write-back, optimistic updates, multi-select, keyboard, undo toasts |
| WS5 snooze + reminders | `7a7d958` | 27/27 | snooze + re-surface sweep; fixed reminder re-fire, nudge dedupe, notification click-through |
| WS6 AI completeness | `ad338bc` | 34/34 | Anthropic/OpenAI BYOK (chat-only), streaming ask, smart reply, label exclusivity, embedder reindex |
| WS7 search & scale | `853544b` | 39/39 | search operators, external-content FTS, retry/backoff, tombstone sweep, virtualization |
| WS8 settings + platform | `6d86643` | 39/39 | editable settings, atomic writes, app menu, tray/badge, powerMonitor, dark mode, a11y, deep-links |
| WS9 packaging (macOS) | `5302985` | 42/42 | dmg + notarize config, native asarUnpack (validated via real pack), auto-update, first-run model UX |

**To ship a signed build (user-supplied):** `build/icon.icns`; Apple Developer ID cert + `APPLE_ID`/`APPLE_APP_SPECIFIC_PASSWORD`/`APPLE_TEAM_ID` (+ `CSC_LINK`/`CSC_KEY_PASSWORD`); replace `publish.url` placeholder; `GMAIL_CLIENT_ID`/`GMAIL_CLIENT_SECRET`/`GRAPH_CLIENT_ID` for real accounts. Then `npm run dist`.

**Tracked residuals (non-blocking):** Gmail archive echo quirk (real Gmail only); rich-text/WYSIWYG compose deferred (HTML send path built, UI sends plain text); no server-side AI stream cancellation; free-text search `total` is approximate; Graph attachment-metadata hydration during list/delta; x64 slice needs a real cross-arch `dist`. Live-only paths (tray/menu/notification-click/deep-links/first-run download) are code-verified but can't be exercised headlessly.

## 1. Verdict

The app is a **polished, read-only mail reader with a genuinely strong local-first spine** (SQLite + FTS5 + sqlite-vec, a real backfill/delta sync engine, real OAuth-capable Gmail/Graph adapters, and on-device AI for embeddings/labeling/catch-up/ask). But it is **functionally hollow as an email client**: the entire write/triage/compose half is absent or unreachable. Provider `send()`/`move()`/`modifyLabels()`/`signIn()` are all implemented yet **dead code** — no IPC channel, handler, or UI ever calls them — so a user cannot send, reply, archive, delete, add a real account, render an HTML email, or open an attachment. The single biggest theme blocking prime time: **the read-only renderer and IPC contract never wired up the already-built write/auth capabilities of the provider layer**, compounded by data-loss risk (no durable drafts/outbox, reminders/nudges that re-fire forever or never re-fire).

## 2. P0 — Blocking / must-fix

| Item | Why it blocks | Effort | Key files |
|---|---|---|---|
| **Compose/send: no IPC channel, handler, or UI** (reply/reply-all/forward/new) | A mail client that can't send mail isn't one. Provider `send()` is fully built but unreachable. | L | `contract.ts` (add `mail:send`), `ipc/handlers/mail.ts`, new Compose UI, `DetailPane.tsx:46,114-117`, `providers/types.ts:102` |
| **No drafts schema/repo/autosave** | In-progress compose lost on close = data loss; no draft folder. | L | `migrations.ts` (new `drafts` table), new `DraftsRepo`, autosave in Compose UI |
| **No durable outbox / undo-send / pending-write table** | Echo reconciler is in-memory only (60s TTL, lost on restart); crash mid-send loses state and lets own writes bounce back as external changes. | L | `echo-reconciler.ts:6-21`, `migrations.ts` (outbox + pending_local_writes tables) |
| **Triage actions absent end-to-end: archive / trash / delete / move / mark-spam** | Most-used email verbs. `provider.move()` implemented but no channel/repo/UI; `DetailPane` "Archive" span is a no-op. | L | `contract.ts`, `ipc/handlers/mail.ts`, `repositories.ts:381`, `DetailPane.tsx:47-48`, `mock-provider.ts:168` |
| **Label/move write-backs never reach provider** | `mail:assignLabel/removeLabel` write local DB only; changes silently revert on next delta sync. | M | `ipc/handlers/mail.ts:39-47` (call `provider.modifyLabels` + echo guard) |
| **No way to add a real account / trigger sign-in** | Real mode yields zero accounts → blank app. `signIn()` not on `MailProvider` interface; no `accounts:*` channel. | M | `providers/types.ts:82-106`, `provider-registry.ts:71-83`, `contract.ts`, new account-add OAuth UI |
| **HTML email bodies never rendered** | Most real mail is HTML → shows empty/garbled. Need sanitized renderer (DOMPurify + sandboxed iframe), remote-image blocking. | L | `DetailPane.tsx:103-109`, `model.ts:87` |
| **No CSP + no remote-image safety** | Once HTML renders, trackers/scripts are an XSS/exfiltration hole. | M | `renderer/index.html` (CSP meta), main `onHeadersReceived` |
| **Attachments never shown or downloadable** | Metadata-only; no download channel; `Graph.attachmentsOf()` returns `[]`. | M | `contract.ts` (`mail:getAttachment`), `graph-provider.ts:515-522`, Gmail `attachments.get`, `DetailPane.tsx` |
| **Inbox shows ALL folders mixed (Sent/Trash/Spam/Drafts intermingled)** | Correctness defect: `ThreadsRepo.list()` has no folder filter. | M | `repositories.ts:233-248`, `contract.ts:20-23`, `InboxPane.tsx:34` |
| **Settings overlay & config are read-only** | Can't change quiet hours, provider mode, Ollama URL/model, embedding model. `ConfigStore.update()` never exposed. | M | `config.ts:64`, `ipc/handlers/app.ts`, `contract.ts` (`settings:get/set`), `Overlays.tsx:35-107` |
| **Dismissed nudge can never re-raise** | Dedupe row is permanent → new replies on a thread go silent forever. | S | `repositories.ts:716-719,748` |
| **Due reminders never leave pending — perpetual re-fire** | No `fired` state; re-scanned every 60s. | S | `heartbeat-service.ts:45-49`, `repositories.ts:688-693` |
| **OS notification has no click-through** | Clicking does nothing — can't focus window/open thread. | S | `heartbeat-service.ts:85-91` |
| **No BYOK cloud AI provider** | Without Ollama, chat/labeling silently degrade to keyword heuristics. | L | `ai/types.ts:18-19`, `index.ts:38`, new OpenAI/Anthropic provider + key entry UI |
| **Packaging not distributable** | `dir`-only targets; no signing/notarization → Gatekeeper-blocked with native modules. | L | `electron-builder.yml:15-24` |

## 3. P1 — Parity gaps

| Item | Why a user misses it | Effort | Key files |
|---|---|---|---|
| **Optimistic updates** — every mutation refetches all threads + open thread; per-message read loop = O(N²) IPC | Visible flicker, scales poorly. | M | `store.ts:210-256,336-340` |
| **Thread-granular mutations** (archiveThread/markThreadRead) | Atomic conversation actions; avoids partial-state bugs. | M | `contract.ts:65-70`, `repositories.ts:179` |
| **Snooze thread/message** (not just reminders) | Defining Inbox/Superhuman triage feature; needs `snooze_until` column + re-surface sweep. | L | `contract.ts`, `migrations.ts:34-71`, scheduler |
| **Multi-select + bulk actions** | No checkbox/range-select/select-all. | M | `InboxPane.tsx:91`, `store.ts:35` |
| **Keyboard triage** (j/k/e/#/r/x/u/s/gi) + cheat sheet | Only Cmd-K + Esc bound. | M | `App.tsx:33-49`, `InboxPane.tsx:91` |
| **Undo toasts + generic error/toast event channel** | No undo; background failures only logged. | M | renderer toast infra, `contract.ts` IpcEventMap, `index.ts:144`, `mail.ts:32` |
| **Pagination / infinite scroll + virtualization** | Hard 200-thread cap; non-virtualized list janks. | M | `store.ts:206`, `InboxPane.tsx:79-103`, `contract.ts:21` |
| **Streaming AI chat/ask over IPC** | Answers pop fully-formed; `ai-worker` stub never spawned. | L | `contract.ts:41,76-85`, `ollama-client.ts:52`, `workers/ai-worker/index.ts`, `store.ts:276` |
| **Search operators** (from:/to:/subject:/has:attachment/is:unread/before:/after:/label:) | `sanitizeFtsQuery` strips `:`. | M | `repositories.ts:779-788`, `contract.ts:35-38`, `search-service.ts:25` |
| **Dedicated search-results UI** | Search only in command palette; `store.search` read by no view. | M | new SearchResults component, `store.ts:42,258-266`, `TitleBar.tsx:20` |
| **Echo reconciler is inert** — `shouldSuppress`/`sweep` never called | Own write-back bounces back as external upsert. | M | `echo-reconciler.ts:27,34`, `sync-manager.ts:126-154` |
| **Graph syncs only Inbox** | Sent/Archive/Drafts/Deleted/Junk never sync. | L | `graph-provider.ts:351,373,509` |
| **Graph HTML messages lose all body text** | Breaks search/embeddings/snippets/labeling for Outlook mail. | S | `graph-provider.ts:504` |
| **No retry/backoff/429/Retry-After handling** | Throttling throws whole sync, marks 'error', no recovery. | M | `gmail-provider.ts:290-298,369-383`, `sync-manager.ts:33-38` |
| **No full-resync tombstone pass** | Server-deleted mail accumulates as orphans after token expiry. | M | `sync-manager.ts:68-105` |
| **Reply threading headers** (In-Reply-To/References) | Graph send ignores `inReplyToThreadId` → replies not threaded. | M | `types.ts:69-76`, `gmail-provider.ts:681-697`, `graph-provider.ts:468-482` |
| **Quoting original on reply/forward** | Every real reply embeds prior message. | M | `types.ts:69-76`, raw-message builders |
| **Bcc + HTML/rich-text compose** | Both providers send text/plain only; no Bcc. | L | `types.ts:70-71`, `gmail-provider.ts:691`, `graph-provider.ts:477` |
| **Attachments on send** | No `attachments` field; single text/plain part. | M | `types.ts:69-76`, `gmail-provider.ts:681-697` |
| **Recipient autocomplete + contacts source** | No contacts table. | M | `migrations.ts` (contacts table), Compose UI |
| **Per-account/alias signatures** | Immediate miss for business email. | S→M | `migrations.ts`, account model, raw-message builders |
| **Smart reply / smart compose (AI drafting)** | Headline differentiator; AI is read-only today. | L | `ai-service.ts`, Compose UI |
| **Attachments blob storage on disk** | Metadata-only; no inline CID images, no lazy fetch. | L | `model.ts:68-73`, `migrations.ts:59-60` |
| **sqlite-vec dim frozen / no reindex on model change** | Changing embedding model silently breaks indexing. | M | `migrations.ts:110-113`, `config.ts:14-15` |
| **AI labels not exclusive** | Reclassification accumulates multiple AI labels. | S | `repositories.ts:505-512`, `labeler.ts:120-122` |
| **Embedder backend-mix corrupts vec similarity** | hash-fallback + transformers vectors share one index. | M | `ai-service.ts:53-67`, `embedding-indexer.ts:53` |
| **Account/folder scoping & unified inbox in UI** | Hardwired to `accounts[0]`; 2nd account invisible. | M | `store.ts:205-207`, `InboxPane.tsx:32`, `SidebarDrawer.tsx:28` |
| **ServiceContainer optional members → `!` everywhere** | Defeats type safety; pre-init handler = runtime crash. | M | `service-container.ts:34-45` |
| **reminders/nudges have no FK/cascade** | Orphan rows after sync delete. | S | `migrations.ts:129-130,141-142` |
| **First-run model-download UX** | App appears to hang on silent multi-hundred-MB HF download. | M | `embedder-transformers.ts:25`, `index.ts:135`, `Overlays.tsx:76` |
| **App menu (Edit/Window roles)** | Cmd+C/V/X/A/Z, Cmd+, Cmd+W/Q broken in composer/search. | M | new `Menu.buildFromTemplate` |
| **Tray + dock/taskbar unread badge** | No persistent signal when window closed. | M | `src/main` (Tray, `setBadgeCount`) |
| **Notifications dropped when no window open** | Suppressed exactly when most useful. | S | `heartbeat-service.ts:84-85` |
| **Reminder complete/snooze UI + tz/recurrence** | Handlers exist but Nudges overlay is static; raw-epoch snooze breaks across DST. | S→M | `Overlays.tsx:177-181`, `store.ts`, `reminders.ts:3-17` |
| **Auto-update** | Shipped users stuck on install version. | M | `package.json`, `electron-builder.yml`, autoUpdater |
| **setAppUserModelId** | Windows notifications/taskbar grouping broken. | S | `src/main` startup |
| **Dark mode + responsive layout** | Light-only, fixed 1280×860 card. | M | `styles.css:1-40`, theme state |
| **Accessibility** — non-semantic controls, no focus styles, no ARIA | Screen-reader/keyboard-only users blocked. | L | `InboxPane.tsx:64-72`, `DetailPane.tsx:42-82`, `styles.css:358,488` |
| **No onboarding / zero-account state** | "Good morning, there." over an empty list, no CTA. | M | `App.tsx:51-69`, `store.ts:137-153` |

## 4. P2 — Polish & hardening

| Item | Why | Effort | Key files |
|---|---|---|---|
| **Undo-send delay buffer + scheduled send** | Gmail/Superhuman staple. | M | `gmail-provider.ts:441-450`, `graph-provider.ts:468-482` |
| **From-address / send-as alias picker** | Aliases captured but unused. | M | `types.ts:11-16`, `gmail-provider.ts:682` |
| **Drag-and-drop / swipe triage** | No drag-to-folder or swipe-to-archive. | M | `InboxPane.tsx:79` |
| **Quick-label palette + action commands in Cmd-K** | Label is a hidden `<select>`; palette only does nav/ask. | M | `DetailPane.tsx:84-100`, `CommandPalette.tsx:60-80` |
| **FTS5 external-content + triggers; index cc/to/filenames** | Standalone FTS risks silent drift. | M | `migrations.ts:101-106`, `repositories.ts:601-606` |
| **Account-scope vec/fts search; incremental thread.recompute** | Cross-account leakage; O(n²) recompute on backfill. | M | `repositories.ts:616-643,202-226` |
| **Migration integrity_check + future-DB guard + pre-migration backup** | Local-first DB is the only copy. | S | `migrations.ts:153-154`, `db.ts:8-18` |
| **Header-based threading fallback + conversation collapse / last-read** | Threading keyed only on provider_thread_id. | M | `migrations.ts:44`, `repositories.ts:182-200`, `DetailPane.tsx:53-112` |
| **`sync:status` request/event channel name collision** | Latent footgun (array vs single payload). | S | `contract.ts:29,79` |
| **Scheduler ↔ powerMonitor/before-quit wiring** | `pauseAll/resumeAll/disposeAll` exist but never called. | S | `scheduler.ts:44-60`, `index.ts` |
| **Preload channel allowlist** | No defense-in-depth; comment overclaims. | S | `preload/index.ts:11` |
| **Cache refreshChatAvailability (TTL)** | Probes Ollama on every ai:status poll. | S | `ai.ts:4-7`, `ai-service.ts:82-86` |
| **Atomic config/secret writes (temp+rename)** | Crash mid-write corrupts OAuth tokens. | S | `config.ts:67`, `secret-store.ts:64-69` |
| **Per-account error backoff + lastSyncedAt coherence** | Failing account hammers API every 30s forever. | S | `sync-manager.ts:33-38`, `repositories.ts:591` |
| **Crash reporter + uncaught/unhandledRejection capture** | No field-crash visibility. | M | `src/main` startup, `index.ts:144` |
| **mailto / deep-link protocol handler** | Can't be default mail app. | M | `src/main` (`setAsDefaultProtocolClient`) |
| **Quiet-hours minutes/per-day/DST** | Integer-hour only, not editable. | S | `heartbeat-service.ts:36-40`, `config.ts:19` |
| **Citation grounding (substring verification) + 'Awaiting reply' heuristic** | Top-hit anchored when model cites nothing; one of 7 labels dead without LLM. | M | `query-service.ts:98-101`, `heuristics.ts:13-56` |
| **Drop redundant `accounts.family` column** | Recomputed via `familyOf()` on read. | S | `migrations.ts:28`, `repositories.ts:170` |
| **OAuth creds provisioning UI + dynamic Graph port** | Env-only creds; fixed port 38274 collides. | S | `gmail-provider.ts:124-130`, `graph-provider.ts:52,162-171` |
| **Adaptive polling / push (Pub-Sub/Graph subscriptions)** | Fixed 30s latency. | L | `gmail-provider.ts:389-402`, `graph-provider.ts:424-433` |
| **Filters/rules automation engine; read-receipts/print** | Beyond-parity power features. | L | `Overlays.tsx`, `DetailPane.tsx` |

## 5. Abstraction tightening (concrete changes)

- **Split `ServiceContainer` into `CoreContainer` (boot) + non-optional `AppContainer`** passed to `registerAll`, eliminating the `c.repos!/c.sync!/c.ai!` non-null assertions throughout every handler (`service-container.ts:34-45`). Pre-init handlers become compile errors, not runtime crashes.
- **Add `signIn`, `getAttachment`, `listFolders`, and draft ops to the `MailProvider` interface** (or an `AuthenticatedProvider` sub-interface) so account-add/attachment flows stay provider-agnostic instead of downcasting to concrete `GmailProvider`/`GraphProvider` (`types.ts:79-106`).
- **Wire `EchoReconciler.shouldSuppress`/`sweep` into `commitBatch`** backed by a durable `pending_local_writes` table — currently zero callers and in-memory only (`echo-reconciler.ts:27,34`, `sync-manager.ts:126-154`).
- **Make mutations thread-granular** (`archiveThread`, `markThreadRead`) with a single batched IPC + ThreadsRepo mutators, replacing the per-message setFlags loop (`contract.ts:65-70`, `repositories.ts:179`, `store.ts:210-256`).
- **Add optimistic local store patches + changeset reconciliation**; stop refetching all threads + open thread on every mutation (`store.ts:222-256,336-340`).
- **Rename event `sync:status` → `sync:statusChanged`** to remove the request/event channel-string collision (`contract.ts:29,79`).
- **Generate a preload channel allowlist from the contract** for defense-in-depth (`preload/index.ts:11`).
- **Move FTS5 to external-content with triggers** — auto-syncs, halves storage, prevents silent search drift on any new write path (`migrations.ts:101-106`, `repositories.ts:601-606`).
- **Key label/filter UI off `LabelId`/well-known, not display-name strings** — magic-string matching breaks on rename/localization (`InboxPane.tsx:35,42-48`).
- **Wire `Scheduler.pauseAll/resumeAll/disposeAll` to `powerMonitor` + `before-quit`** (`scheduler.ts:44-60`, `index.ts`).
- **Spawn the `ai-worker` utilityProcess** (or delete the dead stub) so embeddings/chat run off the main event loop (`workers/ai-worker/index.ts`, `embedding-indexer.ts:53`).
- **Add per-row embedder backend tag + reindex-on-switch** so mixed hash/transformers vectors don't corrupt similarity (`ai-service.ts:53-67`).
- **Expose `ConfigStore.update()` over `settings:get/set`** — it persists but has no caller (`config.ts:64`).
- **Add FK + ON DELETE to reminders/nudges**, or null them in `messages.delete()` (`migrations.ts:129-130,141-142`).

## 6. Recommended execution order

1. **Account onboarding + real-provider reachability** — `accounts:add/signIn/remove` IPC, lift `signIn` onto the interface, add-account OAuth UI, zero-account onboarding state. *Nothing else is testable on real mail until a user can connect an account.*
2. **Folder correctness + reading fidelity** — folder-scoped `listThreads`, Graph all-folders sync + HTML-to-text fallback, sanitized HTML body rendering + CSP + remote-image blocking, attachment download channel/UI. *Make the read path correct before building the write path on top of it.*
3. **Compose / send / reply / forward + drafts + outbox** — `mail:send` channel & handler, durable drafts + outbox + pending-writes schema, compose UI, reply threading headers, quoting, signatures, Bcc. *The headline P0; precedes triage-of-sent-mail and snooze (they depend on send + outbox plumbing).*
4. **Triage + write-back integrity** — archive/trash/delete/move/spam channels, thread-granular optimistic mutations, label/move provider write-back, wire echo reconciler, multi-select + bulk + keyboard shortcuts + undo toasts. *Inbox-zero workflow; depends on the optimistic-update + thread-mutation refactor.*
5. **Snooze + reminders correctness** — thread snooze schema/sweep, fix perpetual reminder re-fire + nudge dedupe, reminder complete/snooze UI, notification click-through. *After compose/triage since it reuses scheduler + mutation plumbing.*
6. **AI completeness** — BYOK cloud provider + key-entry UI, streaming chat over IPC (+ ai-worker process), smart reply/compose, fix label exclusivity + embedder backend tagging + vec-dim reindex. *Differentiator layer; sits on top of a working compose surface for smart-reply.*
7. **Search & scale** — operators + parser, dedicated results UI, pagination/infinite scroll + virtualization, external-content FTS, retry/backoff + resync tombstone pass. *Power-user and large-mailbox hardening.*
8. **Settings, lifecycle & platform hardening** — settings:get/set + editable Settings (signatures/notifications/dark mode/theme), app menu, tray/dock badge, powerMonitor wiring, ServiceContainer split, atomic config/secret writes, crash reporter, a11y pass. *Cross-cutting polish before packaging.*
9. **Packaging & distribution** — dmg/exe/AppImage targets, code signing + notarization (hardenedRuntime/entitlements), auto-update publish feed, setAppUserModelId, first-run model-download UX. *Last: ship it.*

## 7. Open questions (user decisions)

- **OAuth app credentials**: ship bundled/registered Gmail+Graph client IDs, or require users to provide their own keys?
- **AI strategy**: which BYOK providers (OpenAI/Anthropic/Gemini), and is on-device Ollama the default or a fallback? Affects vec-dim/reindex design.
- **HTML rendering approach**: sandboxed `<iframe srcdoc>` + DOMPurify vs `<webview>` — and default remote-image policy (block-all with per-sender allow)?
- **Drafts**: local-only autosave, or also sync drafts to the provider (Gmail/Graph draft APIs)?
- **Undo-send window**: fixed (5–30s) or user-configurable? Affects outbox/scheduler design.
- **Threading model**: Gmail-style labels vs Outlook nested folders as the canonical model, or unify both?
- **Distribution targets/signing**: which OSes ship first, and are Apple Developer ID + Windows signing certs available now?
- **Push vs polling**: ship fixed/adaptive polling, or invest in a hosted webhook relay for instant push?
