# email-ai — Build Plan

## Context
Greenfield local-first AI email client. Locked decisions:
- **Electron desktop** (electron-vite + React 18 + TS strict).
- **On-device AI by default** (transformers.js embeddings + Ollama chat, transformers.js fallback). Provider-agnostic `AIProvider` so **cloud BYOK** (Anthropic/OpenAI) drops in unchanged.
- **Swappable mock providers** (mock-google, mock-microsoft) behind one `MailProvider` interface → real Gmail/Graph adapters swap via a factory, zero call-site edits.
- **Build everything**: AI auto-labels, on-device embeddings + hybrid search, NL ask w/ citations, catch-me-up digest, heartbeat/reminders, simple UI.

Designed via workflow (11 module designers → integration architect). No content leaves device → preserves the Google restricted-scope/CASA carve-out (cloud AI is opt-in, chat-only by default).

## Process model
- **Main** = orchestrator + the **single SQLite writer** (better-sqlite3, sync). Owns migrations, all repositories, provider registry, sync engine, AI service, labeling/catch-up/heartbeat, scheduler, IPC registry.
- **Preload** = one sandboxed `window.api` (invoke + on/once), channel allowlist.
- **Renderer** = React 18 + Zustand, pure reactive view; invokes commands, subscribes to events.
- **UtilityProcess children** = `ai-worker` (embeddings/chat), optional `sync-worker`. **Workers never write the DB** — they return results to main.
- **Ollama** = external OS process over HTTP.

## Data flow
```
mock-google/mock-microsoft ──(MailProvider)──▶ SYNC ENGINE (backfill/delta, echo-reconcile)
   push = signal only; changesSince() is source of truth
        │ normalize (provider→canonical) + idempotent upsert + cursor advance
        ▼  ONE better-sqlite3 transaction
   STORAGE (one Database, Repositories aggregate)
   messages/threads/labels/addresses/attachments · message_vec(sqlite-vec) · messages_fts(FTS5)
   · sync_state · reminders · nudges · catch_up_cache
        │ emits ChangeSet (canonical ULIDs)  ── post-commit, fire-and-forget ──┐
        ├─▶ EMBED QUEUE ─┐                                                      │
        ├─▶ LABEL QUEUE ─┤── AI SERVICE (embed: transformers.js · chat: Ollama→fallback · swap▶ Cloud BYOK)
        └─▶ catch-up ingestArrivals                                            │ writes vectors/labels back
   SEARCH SVC (vec+FTS+RRF) ◀── NL-QUERY (plan→retrieve→synth+cite)   HEARTBEAT (detectors→nudges→OS notif)
        │ IpcResult envelope (invoke) + event channels (sync:* ai:* labels:* embedding:* ask:* catchup:* nudges:*)
        ▼
   PRELOAD window.api ──▶ RENDERER (Zustand stores; 3-pane / ask bar / catch-up / nudges inbox / settings)
   WRITE-BACK: UI invoke ▶ main mutation handler ▶ EchoReconciler.recordLocalWrite ▶ MailProvider.mutate
               ▶ provider echo later suppressed by EchoReconciler
```

## Project layout
```
src/shared/ipc/{contract.ts,channels.ts,types.ts}   # ONE contract, declaration-merged per module
src/main/{index.ts, ipc/{registry,register-all}, core/{service-container,event-bus,utility-host,scheduler,config,paths,logger}}
src/main/{storage, providers, sync, ai, labeling, search, nlquery, catchup, heartbeat}/   # each: register(ctx, ipc) + ServiceContainer slot
src/preload/{index.ts, api.ts, index.d.ts}
src/renderer/src/{App.tsx, ipc/client.ts, stores/*, views/*}
src/workers/{ai-worker, sync-worker, shared/port-rpc.ts}
electron.vite.config.ts · electron-builder.yml · tsconfig.*
```

## Canonical contracts (single source of truth — locked by integration pass)
- **IPC**: one `window.api`; modules augment `IpcRequestMap`/`IpcEventMap` by declaration merging; `IpcResult<T>` ok/err envelope; renderer `ipc/client.ts` unwraps + exposes typed namespaces. No per-module bridges.
- **IDs (branded)**: canonical ULID `MessageId/ThreadId/LabelId` used **everywhere above the provider boundary**. Provider-native `ProviderMessageId/ProviderThreadId` live **only** inside `MailProvider`+normalize. Upsert natural key = `(accountId, providerMessageId)` → stable canonical id.
- **ProviderKind** = `mock-google|mock-microsoft|google|microsoft` (factory) + derived `ProviderFamily = google|microsoft` (semantics dispatch).
- **MailProvider** (the swap point): `connect / backfill(page) / changesSince(cursor) / getMessage / watch / mutate(setFlags|modifyLabels|move|send|draft)`. Push = signal-only. Opaque branded `ProviderCursor` (Gmail historyId & Graph deltaLink both serialize in; nobody parses it). `resyncRequired === cursorInvalidated === 'needs_full_resync'`.
- **Storage rows canonical**: `CanonicalMessage/CanonicalThread/Label` win over all module-local shapes. SQLite snake_case ↔ camelCase DTO mapped at repo edge. **One labels table** reconciles Gmail M:N labels (`message_labels`), Graph folders 1:N (`message_mailbox`, kind=folder, mirrored to a wellKnown label), Graph categories; AI/manual/provider coexist via `source` (manual wins) + `label_overrides` for exclusive groups.
- **Repositories aggregate**: storage owns ONE `Database` + ONE `Repositories`, injected via ServiceContainer. Every "store" (sync_state, labeling, catch-up cache, reminders/nudges, embeddings) is a repository on it. One migration runner, globally-numbered migrations, one `schema_version`.
- **ChangeSet**: the event every downstream module keys off (embed enqueue, label enqueue, catch-up patch, UI invalidation); carries canonical ULIDs only. `mailboxVersion` counter per account bumps each commit (catch-up staleness + UI status).
- **AIProvider**: `embed(texts)→Float32Array[]` (matches sqlite-vec), `chat(msgs,{json?,jsonSchema?})→text`, first-class `chatStream`+`ChatChunk`, `capabilities{embedDim,ctx,supportsTools,supportsStreaming}`. `embedDim` is load-bearing: change → storage recreates vec0 table + gated re-embed. Consumers **must** zod-validate (local models drift).
- **SearchService**: one hybrid backend (sqlite-vec ANN + FTS5 + RRF), used by Search UI (IPC) and nl-query (in-process). Chunk embeddings collapse to message-level via max-score; citations reference `messageId`.
- **Scheduler**: app-shell owns one generic timer service; sync + heartbeat register timers on it (one place to pause/resume on suspend/quit).
- **Streaming over IPC**: invoke returns `runId`; chunks delivered as events keyed by runId; renderer ignores stale runs.

## Build phases (each ends runnable)
| Ph | Goal | Modules | Deliverable | Effort |
|----|------|---------|-------------|--------|
| **0** | App shell + IPC seam | app-shell | `electron-vite dev` opens sandboxed window (contextIsolation+sandbox+CSP); `ping` round-trips through IpcResult; UtilityHost spawns a worker over MessagePort; native deps externalized + asarUnpack'd | ~3–4d |
| **1** | Storage + canonical schema | storage | DB opens WAL+FK; migration 001 = full schema; sqlite-vec loads; idempotent upsert→stable ULID; FTS round-trip; vitest green | ~1w |
| **2** | **Mock provider + sync live in barebones UI (first real app)** | mock-providers, sync, app-shell | Connect mock-google+mock-microsoft; backfill streams into virtualized list; simulated push updates live; cursor survives mid-page crash; contract test passes both mocks | ~1.5–2w |
| **3** | AI layer behind facade | ai-provider | First-run model download; `embed`→384-d vectors from worker; `chat`→Ollama w/ transformers.js fallback (health-gated); CloudProvider stub type-checks; Settings shows provider/model/health | ~1.5w |
| **4** | Label + embed + search onto sync | embeddings-search, labeling | ChangeSet fan-out auto-embeds + auto-labels; label chips + confidence + manual override; hybrid search bar (kw+semantic+RRF); backfill labeling low-priority | ~2w |
| **5** | Natural-language ask | nl-query | Streamed grounded answer w/ verified `[n]` citations + follow-ups; scripted fallback w/o tool-calling; hallucinated citations dropped; honest no-evidence | ~1.5w |
| **6** | Catch-me-up + heartbeat/reminders | catch-up, heartbeat | Cached `DigestResult` (grouped AI summaries + action/awaiting items), patched on arrivals; scheduler fires due reminders + detector nudges (awaiting-reply, unanswered-important, commitments) → in-app inbox + OS notif w/ dedupe/quiet-hours; follow-up-if-no-reply auto-resolves | ~2–2.5w |
| **7** | Polish + real-adapter seams + write-back | ui, providers (real skeletons), ai (Cloud), sync (echo) | Optimistic mutations reconcile via echo suppression; BYOK key entry (write-only keychain) + provider swap; gmail/graph adapter skeletons compile vs unchanged interface; embed-dim-change→gated re-embed; status strip/toasts; batched live events | ~2w |

Total ~12–14 weeks solo to a polished mock-backed app with real-adapter seams proven. UI direction (from the mockups) feeds Phase 7 (and the barebones shell in Phase 2).

## Top risks (mitigations baked into early phases)
- **Native packaging** (better-sqlite3, sqlite-vec, onnxruntime-node, keytar): externalize + asarUnpack + electron-rebuild ABI match — **solve in Phase 0/1 before anything else.** #1 day-one failure.
- **Single-writer discipline**: workers never open DB for writes; second writer = corruption.
- **Cursor-advance atomicity**: `sync_state.cursor` advances in the **same transaction** as the batch upsert, or a crash loses mail; correctness rests on `(accountId, providerMessageId)` unique + ON CONFLICT.
- **embedDim lock-in**: vec column dim baked at DDL; model switch (384→1536) = drop+recreate+full re-embed → must be resumable background job w/ UI.
- **Local-model unreliability**: Ollama may be absent; small models drift from JSON + lack tools. Labeling (zod-salvage + heuristic + fyi@0 fallback), nl-query (scripted + substring-verified citations), catch-up (extractive fallback) must work **without** structured output/tools.
- **On-device throughput**: embedding/labeling tens of thousands of msgs on CPU can take hours → worker threads, bounded concurrency, newest-first backfill, header heuristics, low-priority queues, progress UI.
- **Echo/fingerprint drift**: one shared `fingerprint()` on write + ingest paths, round-trip tested.
- **IPC drift + event volume**: CI typecheck gates contract merges; `apply*` reducers idempotent upsert-by-id + batched (rAF) over virtualized list.

## Unresolved questions (need your call)
1. **Self-identity**: is "me" one address or a per-account alias/send-as set? (awaiting-reply, directToMe, outbound detection depend on it; `AccountProfile` may need an alias list.)
2. **Cloud AI privacy policy**: allow cloud **embeddings** (sends body text off-device) or restrict cloud to **chat-only** w/ explicit consent? embed-dim-change = auto re-embed vs user-gated w/ cost warning?
3. **Multi-account scope**: Catch-me-up + inbox/search = unified across accounts, or per-account tabs (default)?
4. **Body/attachment storage**: full body_html + raw RFC822 inline in SQLite, vs large bodies/attachments on disk w/ lazy `body_fetched` flag?
5. **Backfill order**: newest-first (recommended — recent mail searchable immediately) vs oldest-first?
6. **Reminders scope v1**: one-shot `at` + follow-up-if-no-reply only, or recurring (rrule)? Quiet-hours = app default (22:00–08:00 local) / per-user / OS-DND? (DST/tz on snooze.)
7. **Echo/job durability v1**: persist `pending_local_writes` (crash-safe) or in-memory+TTL?
8. **App name** (mockups use "Lumen" placeholder).

## Verification
Per phase: `npm run typecheck` gates the contract; `vitest` for storage/sync/provider contract tests (run both mocks through the same suite); `electron-vite dev` for the end-to-end milestones (Phase 2 = first visible app). Phase 4+ verified by labeling/searching the seeded mock mailbox and watching live IPC events update the UI.
```
```
