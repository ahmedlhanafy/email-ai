# Lumen

A local-first AI email client built with Electron, React, and TypeScript. Embeddings always stay on
the device; chat features can use local Ollama or opt-in Anthropic/OpenAI models configured by role.

## What works (mock-backed, end-to-end)

- **Sync engine on the client** — backfill + incremental delta + simulated push, behind one
  `MailProvider` interface. Two seeded mock accounts (Gmail + Outlook) are active by default.
- **Real Gmail + Microsoft Graph adapters** — implemented against the same interface; swap in via the
  provider factory once OAuth creds are set (see below). Mocks stay active until then.
- **AI auto-labeling** — every message is classified (Action needed / Awaiting reply / FYI /
  Newsletter / Receipt / Meeting / Social). LLM via Ollama when available, deterministic heuristic
  fallback otherwise.
- **On-device embeddings + hybrid search** — transformers.js (`bge-small`, fallback: deterministic
  hash embedder) into sqlite-vec, fused with SQLite FTS5 via Reciprocal Rank Fusion.
- **Natural-language ask** — retrieve → grounded LLM answer with substring-verified citations to real
  messages; honest "no evidence" when nothing matches.
- **Heartbeat + reminders** — background scheduler raises deduped nudges (due reminders, stale
  action-needed mail) with OS notifications; one-shot + follow-up reminders.
- **Generic UI** — 3-pane mail, ask/search bar, Brief/Focus view, nudges inbox, settings. Functional and
  intentionally plain (UX direction TBD — see `mockups/` for explored directions).

## Architecture

Single Electron **main** process owns the SQLite single-writer, sync, AI, and all services behind a
typed IPC contract; **renderer** is a pure Zustand view. See `BUILD-PLAN.md` for the full design and
`sync-engine-report.html` for the sync-engine research.

```
mock/real providers → sync engine → SQLite (sqlite-vec + FTS5) → AI (embed/label) →
  search / ask / brief / heartbeat → typed IPC → React UI
```

## Run

```bash
npm install
npm run rebuild        # rebuild native modules (better-sqlite3) for Electron's ABI
npm run dev            # launch the app (mock accounts, on-device AI)
```

Configure models in Settings. [Ollama](https://ollama.com) can power the Writer and Small roles; the
tool-using Companion requires an Anthropic or OpenAI model. Features with deterministic/extractive
fallbacks continue to work without chat, while Brief, decomposition, and Companion are unavailable.
Embeddings download a small model on first run, or fall back to a deterministic offline embedder.

## Verify

A headless self-test harness runs the storage / sync / AI / search / features suites under the real
Electron ABI:

```bash
npm run build
npx electron . --selftest                 # all suites
npx electron . --selftest storage sync    # specific suites
```

## Connect real accounts (optional)

The Gmail/Graph adapters are built and inactive until configured:

- Gmail: set `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` (OAuth desktop client, loopback redirect).
- Outlook: set `GRAPH_CLIENT_ID` (Azure AD public client, redirect `http://localhost:38274`).

Then set `providerMode: "real"` and sign in. Tokens are stored encrypted via Electron `safeStorage`.

> Note: production Gmail access to `gmail.modify`/`readonly` requires Google's restricted-scope CASA
> security assessment (annual, paid) **if** mail content reaches a server you control. Pure on-device
> processing (as here) preserves the client-only carve-out — keep AI inference on-device to avoid it.
```
