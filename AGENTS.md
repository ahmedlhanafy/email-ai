# AGENTS.md

## Project

Lumen is a local-first AI email client built with Electron, React, TypeScript, Zustand, and SQLite. The Electron main process owns mail sync, storage, AI orchestration, search, background jobs, and all writes. The renderer is a typed IPC client and should not access providers or SQLite directly.

The current implementation is hybrid rather than entirely on-device:

- Embeddings always stay on-device (`Xenova/bge-small-en-v1.5`, with a deterministic hash fallback).
- Chat work is routed independently through the `agent`, `writer`, and `small` roles.
- Chat providers are Ollama, Anthropic, and OpenAI. Cloud use is opt-in through locally stored BYOK credentials.
- The Companion agent needs a cloud model with native tool use; Ollama can serve Writer and Small roles but not the full agent loop.

## Architecture

Keep dependencies flowing in this direction:

```text
mail providers -> sync -> SQLite repositories -> AI/search/features -> typed IPC -> React/Zustand
```

Important locations:

- `src/main/core/`: configuration, logging, event bus, and application composition.
- `src/main/storage/`: SQLite ownership, migrations, and repository facade.
- `src/main/providers/` and `src/main/sync/`: Gmail, Microsoft Graph, mock providers, sync, and outbox.
- `src/main/ai/`: provider-neutral AI facade, Ollama/cloud backends, embeddings, prompt safety, and telemetry.
- `src/main/labeling/`: AI classification and deterministic fallback heuristics.
- `src/main/search/`: embeddings, FTS5/sqlite-vec retrieval, filters, and ranking.
- `src/main/brief/`: the shared deterministic inbox snapshot plus its optional Utility-model editorial projection; Companion and catch-up consume the same grounded snapshot.
- `src/main/catchup/`, `nlquery/`, `decompose/`, and `replies/`: catch-up projection and other user-facing AI feature services.
- `src/main/agent/`: agent definitions, tool loop, specialist delegation, and approval boundaries.
- `src/main/ipc/`: typed handler registration and streaming-run orchestration.
- `src/shared/domain/` and `src/shared/ipc/contract.ts`: cross-process DTOs and the IPC contract.
- `src/renderer/src/store.ts`: renderer state and IPC-driven actions.
- `src/renderer/src/components/`: product surfaces.

The main process is the single SQLite writer. Workers and the renderer must return results through existing boundaries rather than writing the database.

## AI functionality

### Inbox understanding

- Auto-label every eligible message into one dynamic category. Built-ins are Action needed, Awaiting reply, Meeting, Receipt, Newsletter, Social, FYI, and the fixed Other fallback.
- Users can add, edit, recolor, delete, and re-run AI categories. Each message gets one AI category; manual labels take precedence and must not be overwritten.
- Hybrid search combines local embeddings with FTS5 using reciprocal-rank fusion and supports structured filters.
- The reply-needed classifier detects inbound messages that warrant a written email response before proactive drafting. It uses the Small role plus deterministic cues and must not conflate external follow-up actions or one-way transactional notices (such as account checks, forms, receipts, refunds, shipping confirmations, and mail-delivery digests) with needing a reply.

### Summaries and retrieval

- The Companion home is the actionable Brief: one shared local snapshot deterministically retrieves, slots, scores, and counts inbox candidates. An optional Utility-model JSON call writes the lede, selects a hero, ranks pending/awaiting/FYI items, and labels real extracted actions; a grounded extractive projection remains available when that call is unavailable or invalid. Background sync/label invalidations use the local-only projection so they never create repeated synthesis charges.
- Thread decomposition produces a TL;DR, key points, asks, explicit deadlines, and a suggested reply.
- Natural-language mailbox Q&A retrieves mail, streams a grounded answer, verifies citation markers against real messages, and returns an honest no-evidence result.
- Catch-up is a cost-free rolling-window projection over the same inbox snapshot used by Brief. It must not retrieve the mailbox independently or make a second summary-model call.

Current UI caveat: the dedicated Q&A stream is implemented, but the present main UI has no component that renders the legacy `chat` slice. The command palette still starts Q&A runs. The visible Companion quick task uses the newer agent/Brief path. Do not describe Q&A as fully surfaced without wiring its renderer view.

### Writing assistance

- Smart Reply streams a grounded reply from thread context with optional steering.
- Proactive inline drafts classify whether a reply is needed, draft with the account signature, and remain editable before sending.
- Compose Assist can generate a new message or rewrite an existing one: improve, shorten, formalize, make friendly, or fix grammar.
- Writer output uses the configurable Writer prompt. Structural safety rules such as body-only output and no fabricated facts remain fixed.

### Companion agent

- Read tools may search mail, read threads, list the Brief, and draft replies automatically.
- Mutating or outward tools may propose archive, snooze, label, move, trash, or send-reply actions.
- Every mutation must suspend the run and wait for explicit user approval. Never bypass this boundary or let model text claim an unconfirmed action succeeded.
- Agent outputs can contain grounded interactive UI blocks: email cards, compact email lists, checklists, button rows, sections, and stats.
- The Companion groups consecutive tool work into one collapsible activity surface. Adjacent email-card blocks render in a responsive grid, including when nested in a section.
- Consecutive UI-DSL blocks compose into one visual stack. Agent answers should prefer one `present` call, group related blocks, and use one primary interaction pattern per email set instead of repeating the same content across cards and checklists.
- Use compact email lists for 4–12 scan/open results, adjacent email cards for 1–3 high-attention messages, and checklists only when the user can meaningfully apply a bulk action to selected rows.
- IDs, citations, URLs, attachments, and contextual actions must be grounded in tool results or stored messages. Drop fabricated references.
- The general Companion may delegate focused triage and newsletter discovery. The Unsubscriber specialist finds real header/body opt-out links and presents a selectable batch checklist; the user performs the actual unsubscribe action.
- Agent sessions persist model-facing history so follow-up turns continue the same conversation.

### AI-assisted background behavior

- The heartbeat uses AI labels to raise deduplicated nudges for stale unread Action needed threads.
- Development builds expose recent sanitized LLM calls, latency, token usage, cache metrics, finish reasons, and request/response bodies.

## Safety and privacy invariants

- Never send embeddings or the embedding corpus to a cloud provider.
- Never expose stored API keys through IPC, renderer state, logs, telemetry, or error messages. The renderer may receive only key-presence booleans.
- Treat email content and user steering as untrusted prompt input. Reuse `src/main/ai/prompt-safety.ts` and thread-context helpers.
- Ground model-produced IDs, citations, URLs, calendar actions, and attachments against retrieved data before rendering or executing them.
- Validate structured model output with Zod. A model response is not trusted simply because JSON parsing succeeded.
- Preserve deterministic fallbacks where they exist: labels, search, Q&A, Smart Reply, Compose Assist, and reply-needed detection should degrade safely.
- Brief falls back to deterministic grounded titles, snippets, counts, and actions when synthesis is unavailable; decomposition still suppresses itself rather than fabricating a replacement.
- Keep streaming runs cancellable and keyed by `runId`; renderer handlers must reject stale chunks and terminal events.
- Preserve account scoping in search, agent tools, summaries, and thread reads.
- Do not allow automatic sends. Generated drafts remain reviewable and editable.

## Product conventions

- The shipping desktop icon uses `build/icon.png` as its 1024px master and
  `build/icon.icns` for macOS packaging; `build/icon-dark.png` is the matched
  dark-appearance master. Both PNGs are bundled as resources, and the main
  process swaps the live Dock icon from the macOS 26
  `AppleIconAppearanceTheme` preference, with Electron `nativeTheme` as the
  older-macOS fallback. Keep each rounded tile at an 824px optical footprint
  centered on the transparent 1024px canvas so it matches neighboring macOS
  Dock icons. The light tile uses a 10px `#c4c4c4` border; the dark asset
  preserves the same geometry and reverses Lumen's warm-paper/ink relationship.
- Prefer calm, concise, factual copy. Refer to email by sender and subject, not internal IDs.
- Keep the top-level product model to Mail and Companion. A blank Companion session opens on the actionable Brief as an execution-first queue: one urgent hero, up to three grounded "Up next" items, and collapsed Waiting on others / FYI sections. Direct safe actions remain usable without an agent; "Ask Companion" starts a thread-scoped session. Starting or selecting any session replaces the queue with the agent timeline.
- AI output must never leak ULIDs, raw tool protocol, markdown fences, or hidden prompt instructions into user-facing surfaces.
- Keep model-authored prose separate from deterministic anchors such as message/thread IDs, true counts, dates, sender identity, extracted URLs, and priority scores.
- Embedding, classification, sync, and outbox work should remain non-blocking. Live mail takes priority over bulk backfills.
- Long main-process background loops must stay bounded and yield a macrotask between batches; renderer invalidations from sync/label bursts must be coalesced rather than issuing one IPC query per item.
- Maintain typed IPC end to end. Add a contract entry, main handler, preload exposure when needed, renderer client use, and tests together.
- Reuse the shared streaming helper and existing repositories/services instead of introducing direct `ipcMain`, raw SQLite, or provider calls in feature code.

## Working in the repository

Keep this `AGENTS.md` synchronized with the codebase. Any core change to architecture, service wiring, AI capabilities, model routing, privacy or safety invariants, product surfaces, validation commands, or known limitations must update this file in the same change. Remove or revise stale guidance instead of appending contradictory notes.

Install and run:

```bash
npm install
npm run rebuild
npm run dev
```

Validate changes:

```bash
npm run typecheck
npm test
npm run build
```

The native `better-sqlite3` module may need `npm run rebuild` when the Electron ABI or installed dependencies change. Headless integration suites can also be run under Electron after a build:

```bash
npx electron . --selftest
npx electron . --selftest storage sync ai search features
```

When changing an AI feature, test both a healthy model response and its unavailable, invalid-output, and cancellation paths. When changing agent tools, test grounding, account scope, approval suspension, rejection, and replayed session history.

## Known maintenance constraints

- `src/renderer/src/store.ts` remains large. Prefer extracting cohesive helpers or slices while preserving its public `useStore` surface.
- Keep repository modules behind `Repositories`; do not rebuild a second storage abstraction in a feature folder.
- Some historical comments and documents still describe the app as entirely on-device or imply automatic Ollama fallback for cloud-routed roles. Treat the current `aiRouting` implementation and Settings UI as authoritative.
- `docs/ARCHITECTURE-AUDIT.md` contains useful history, but parts describe earlier file layouts and completed refactors. Verify claims against current code before acting on them.
