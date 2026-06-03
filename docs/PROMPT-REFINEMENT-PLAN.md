Verified. Confirmed: `verifyCitations` does default to `[citations[0]]`, `requestSignal(opts)` is already used in cloud-provider but `AbortSignal.timeout` only in ollama, Anthropic version is `2023-06-01`, instruction-before-context ordering confirmed, no `maxTokens` on labeler/catchup. The audit's file:line references are accurate. Here is the synthesized plan.

---

# Email-AI — Prompt & Inference-Harness Refinement Plan

## 1. Verdict

The AI layer is **architecturally mature but prompt-naive**. The harness fundamentals are strong: clean `AIService` abstraction, universal zod-validated JSON with deterministic fallbacks, per-task temperature discipline, streaming, and prompt-cache plumbing already wired. The weak link is the **prompts themselves** (terse, under-specified, missing few-shot anchors and explicit grounding contracts — fatal for the default Ollama 3B) plus **three harness defects that silently waste money and degrade quality**: (a) Anthropic cache layout is inverted (instruction-before-context = zero cache hits), (b) no per-task `maxTokens` so cheap classification burns a 1024-token budget, and (c) embeddings lack BGE query/doc prefixes and body-cleaning, capping retrieval recall. **Biggest lever:** fix the harness primitives (cache order, per-task budgets, embedding prefixes) once, then drop in the stronger prompts — the prompts are worthless on a 3B model if retrieval feeds them noisy context.

---

## 2. High-priority refinements (merged across domains)

| Change | File:site | Why (ML rationale) | Risk |
|---|---|---|---|
| **Reorder Anthropic system blocks: cacheable context FIRST, instruction second (no cache_control)** | `cloud-provider.ts:88-95` | Cache prefix must be stable+first; instruction varies per call. Current order guarantees 0% cache reuse on every cached path (ask, smart-reply). | Low — reorder only |
| **Bump Anthropic API version `2023-06-01`→`2024-06-01`** | `cloud-provider.ts:44, ~109` | 2yr-stale version; prompt-cache + newer fields need current version. | Low |
| **Per-task `maxTokens`: labeler=64, catchup=256, query=400, smart-reply=600(keep)** | `labeler.ts:94`, `catchup:153`, `query:90`, `smart-reply:54` | Classification needs ~20 tok; 1024 default wastes cost and invites runaway generation on weak models. Caps stop JSON drift mid-object. | Low |
| **Add BGE query/doc instruction prefixes** | `embedding-indexer.ts:74` (doc), `search-service.ts:103` (query) | bge-small-en-v1.5 is asymmetric; missing prefix degrades vec recall → noisier QA/reply context. Highest-leverage retrieval fix. | **Med — requires full re-index** |
| **Strip quoted replies + signatures before embed/label** | new util → `embedding-indexer.ts:74`, `labeler.ts:91` | Quoted `>` chains + footers dilute embeddings and mislead intent classification. | Med — needs re-index to fully benefit |
| **Rewrite labeler prompt: all 7 categories + decision tree + confidence calibration** | `labeler.ts:80-87` | Only 3 of 7 categories defined; 3B drifts. Decision tree + examples cut fallback rate (~15%→~8% per audit). | Low |
| **Rewrite NL-ask prompt: explicit grounding contract + strict `[n]` citation rules** | `query-service.ts:155-164` | Weak models treat "ONLY" as a hint; explicit "uncited sentence = don't write it" + bracket-only format reduces hallucinated indices. | Low |
| **Harden `verifyCitations`: detect+log out-of-range cites; return `[]` not `[citations[0]]` when none valid** | `query-service.ts:174-182` | Defaulting to top hit attaches a wrong citation to an answer that cited nothing/garbage — erodes trust silently. | Low–Med (UI must render empty-citation case) |
| **Improve query extractive fallback to surface top-hit snippet** | `query-service.ts:185-191` | Current "most relevant message is X" answers nothing when LLM is down. | Low |
| **Catchup: post-parse validate all input group keys present; else extractive** | `catchup-service.ts` post-`safeParse` | `.find()` silently leaves missing groups on count-only fallback → inconsistent digest. | Low |
| **Sanitize + length-cap smart-reply `instruction` (prompt-injection guard)** | `smart-reply-service.ts:97-98` | Raw user instruction spliced verbatim; Ollama has no guardrails against "ignore above". | Low |
| **Add `contextWindow` + per-task `maxTokens` awareness to `AICapabilities`; default temp 0.2→0** | `ai.ts`/types, `cloud-provider.ts:108`, `ollama-client.ts:116` | Consumers hardcode char budgets blind to model; 0.2 default mismatches deterministic tasks (only smart-reply wants warmth). | Low |
| **Wire `requestSignal(opts)` into Ollama (replace static `AbortSignal.timeout`)** | `ollama-client.ts:77,82` | Renderer cancellation ignored on Ollama → wasted tokens when user closes dialog. | Low |

---

## 3. Per-prompt rewrites (drop-in ready)

### 3a. Labeler — `labeler.ts:80-87` (system content string)
```
You classify emails into exactly ONE category. Respond ONLY with JSON, no markdown, no preamble:
{"label": "<one category below>", "confidence": <0.0-1.0>}

CATEGORIES (pick the MOST SPECIFIC first):
1. "Action needed" — recipient MUST do, decide, approve, or reply. Requests, approvals, decisions, deadlines the recipient owns. e.g. "approve the Q3 budget by Friday".
2. "Awaiting reply" — recipient already acted and now WAITS on the other party. e.g. "pending your sign-off", "we're waiting to hear back".
3. "Meeting" — calendar invite, sync, standup, reschedule. Tag as Meeting even if it has action items. e.g. "1:1 Friday 3pm".
4. "Receipt" — transactional/automated: order, invoice, payment, password reset. e.g. "Order #123 shipped".
5. "Newsletter" — bulk/digest/marketing, unsubscribe present. e.g. "weekly digest".
6. "Social" — casual, personal, social-network notification. e.g. "grab coffee?", LinkedIn notification.
7. "FYI" — informational only, fits none above, no action required.

DECISION TREE: calendar invite→Meeting; automated/transactional→Receipt; bulk/marketing→Newsletter; personal/social→Social; asks for action/decision/reply→Action needed; recipient replied & waiting→Awaiting reply; else→FYI. Overdue payment→Action needed (not Receipt).

CONFIDENCE: 0.9-1.0 obvious; 0.7-0.8 some ambiguity; 0.5-0.7 you picked most-likely; <0.5 genuinely unsure (still pick one).
```
*Changed:* all 7 categories defined (was 3) + decision tree + confidence calibration; removes vague "Be strict".

### 3b. NL-Ask synthesis — `query-service.ts:155-160` (system) + `:161` (user)
**System:**
```
You are a precise email assistant. Answer the user's question using ONLY the numbered email context provided. You have NO access to training knowledge, general facts, or assumptions — only the numbered context is true.

RULES (violation = failure):
1. Every factual sentence MUST end with a citation [n]. If you cannot cite a sentence, do not write it.
2. Cite ONLY numbers that exist in the context. Citing a number not present (e.g. [7] when only [1]-[5] exist) is a hallucination.
3. Cite with square brackets only: [1], [2]. Never "source 1", "(1)", or a bare trailing number.
4. Never invent senders, dates, facts, or citation numbers.
5. If the context does not answer the question, reply exactly: "I could not find that in your mail." and cite nothing.
Be concise (1-3 sentences). Do not hedge with "it seems" or "probably".
```
**User:**
```
Question: ${question}

CONTEXT (the ONLY emails you know about):
---
${context}
---
Answer (cite [n] after every fact):
```
*Changed:* explicit grounding contract + parametric-knowledge ban + strict bracket-only citation format with concrete failure examples.

### 3c. Catch-up digest — `catchup-service.ts:136-144` (system content string)
```
You write a concise "catch me up" email digest. You are given email groups, each with a key and a few sample messages (subject, sender, snippet).

Respond ONLY with JSON, no markdown, no preamble:
{"summary": "<one headline sentence>", "groups": [{"key": "<exact key>", "summary": "<one specific line>"}]}

- "summary": ONE headline (~10 words) on what matters MOST — prioritize urgent action items or unexpected changes. e.g. "3 budget approvals need you, 2 client requests awaiting reply."
- Each group "summary": ONE factual line naming SPECIFIC people/topics, never a bare count. e.g. "Sarah waiting on Q3 budget sign-off, James needs deploy approval." Avoid "multiple items" / "various messages."
- You MUST output a summary for EACH of these EXACT keys (no omissions, no new keys): ${keys.join(', ')}.
- Do not invent people or topics not in the messages. Be specific and brief.
```
*Changed:* operationalizes "opinionated" with examples, forbids generic phrasing, and hard-requires all keys (paired with post-parse validation in §2).

### 3d. Smart-reply — `smart-reply-service.ts:104-108` (system) + `:111` (user)
**System:**
```
Your output is ONLY the email reply body — no subject line, no "Subject:", no greeting placeholder like "[Name]", no sign-off template, no quotes, no markdown fences. The body starts immediately and ends after the last sentence.

You draft email replies on behalf of the user. Use ONLY facts present in the thread context (names, dates, prior commitments, specific requests). NEVER invent facts, names, dates, numbers, links, or commitments. Match a professional, concise tone. Aim for 2-4 sentences. If the context is insufficient, keep the reply general rather than guessing; if the request is unclear, ask for clarification instead of assuming.
```
**User** (with sanitized `steer`, see §2):
```
Subject: ${subject}

Thread history (oldest to newest):
${context}

Your task: ${steer}

Draft your reply to the MOST RECENT message only — do not reply to the user's own prior messages. Output ONLY the reply body.
```
*Changed:* leads with output-format guard, adds 2-4 sentence length target, "reply to most recent only", and clarification-over-guessing.

---

## 4. Harness changes (code-level)

**4.1 Per-call-site temperature / maxTokens**
- `labeler.ts:94` → `{ json: true, temperature: 0, maxTokens: 64 }` *(comment: deterministic classification)*
- `catchup:153` → `{ json: true, temperature: 0, maxTokens: 256 }`
- `query:90` (stream) → `{ temperature: 0, maxTokens: 400, cacheableContext }`
- `smart-reply:54` → keep `temperature: 0.3, maxTokens: 600` *(only generative task; comment why)*
- Harness defaults `cloud-provider.ts:108` & `ollama-client.ts:116`: `0.2 → 0` (let smart-reply opt into warmth explicitly).

**4.2 Structured-output mode** — keep current backend-specific JSON + zod salvage; add detailed failure logging at the salvage point (raw output + `parsed.error.message`) so drift is diagnosable. For labeler, log actual vs default confidence. For Anthropic, embed the zod-derived schema text into `jsonInstruction()` instead of a generic "respond with JSON".

**4.3 Prompt-cache layout** — `cloud-provider.ts:88-95`: push `cacheableContext` block **first** with `cache_control:{type:'ephemeral'}`, then the instruction block with **no** cache_control. Update version header to `2024-06-01`. Optionally log `cache_read_input_tokens` / `cache_creation_input_tokens` from the response at debug.

**4.4 Model routing** — add optional `modelOverride?: string` to `ChatOptions`. Defaults: labeling/smart-reply → Haiku (speed); NL-ask → Sonnet when backend is cloud (citation accuracy). `ai-service.ts` honors override only for cloud backend.

**4.5 Capabilities ctx/token budget** — add `contextWindow: number` to `AICapabilities`; populate from a `chatModel→window` map in `ai-service.ts`. Consumers downscale char budgets when `contextWindow < 4000` (Ollama path).

**4.6 Embedding prefixes** — doc side `embedding-indexer.ts:74`: prefix body with `Represent the following email for retrieval: `; query side `search-service.ts:103`: `Represent the question for retrieval: ${text}`. **Requires a full vector re-index** (mixing prefixed/unprefixed vectors corrupts similarity) — gate behind the reconcile/rebuild path that already exists.

**4.7 Body cleaning** — new `stripQuotedAndSignature(body)` util: drop `>`-prefixed lines, signature markers (`-- `, `Sent from`, trailing dash-divider blocks). Apply at `embedding-indexer.ts:74` and `labeler.ts:91` before truncation.

**4.8 Cancellation** — `ollama-client.ts:77,82`: replace `AbortSignal.timeout(120_000)` with `requestSignal(opts)` (already imported pattern in cloud-provider).

---

## 5. Apply order (independently verifiable stages, no file collisions)

**Stage 1 — Harness primitives (no prompt changes).** Files: `cloud-provider.ts`, `ollama-client.ts`, `ai.ts`/types, `ai-service.ts`. Cache reorder + version bump, default temp→0, `requestSignal` in Ollama, add `contextWindow` + `modelOverride` to capabilities/options. Verify: cache token logs show reads on 2nd identical ask; cancel a stream mid-flight on Ollama.

**Stage 2 — Per-task budgets.** Files: `labeler.ts`, `catchup-service.ts`, `query-service.ts` (call-site opts only). Add `maxTokens` per §4.1. Verify: outputs still parse; token usage drops on classification.

**Stage 3 — Prompt rewrites (independent per file).** Files: `labeler.ts` (§3a), `query-service.ts` (§3b), `catchup-service.ts` (§3c), `smart-reply-service.ts` (§3d). Each is a self-contained string swap — apply/verify one at a time. Verify on a fixed eval set: label accuracy, citation validity, digest key-completeness, reply length/leak.

**Stage 4 — Validation/fallback hardening.** Files: `query-service.ts` (`verifyCitations` + extractive fallback), `catchup-service.ts` (key-presence check), `smart-reply-service.ts` (`sanitizeInstruction`). Each adds logging; no behavior regression when LLM healthy. Coordinate Stage-3 and Stage-4 edits to `query-service.ts`/`catchup-service.ts`/`smart-reply-service.ts` (same files) — do Stage 3 then Stage 4 sequentially to avoid edit collisions.

**Stage 5 — Embeddings (highest blast radius, do last + behind rebuild).** Files: `embedding-indexer.ts`, `search-service.ts`, new `text-clean.ts` util. BGE prefixes + body cleaning. **Triggers full re-index** — ship behind the existing reconcile path and validate vec recall before/after. Body-cleaning util also touches `labeler.ts:91` (coordinate with Stage 3's labeler edit — apply Stage 3 first).

---

## 6. Don't-touch (already correct)

- **Fallback architecture** — LLM→heuristic/extractive/templated everywhere; `NoChatBackendError` boundary. Keep.
- **Zod-validated JSON discipline** + `safeParse` salvage. Keep (only add logging).
- **System/user role separation** across all four prompts — clean, injection-resistant. Keep.
- **Mutually-exclusive AI label enforcement** (`assignAiCategory` clears prior labels). Keep.
- **Privacy model** — embeddings stay on device (transformers.js + hash fallback), cloud chat is opt-in BYOK. Keep.
- **Streaming + `runId` race-discard** in smart-reply/ask. Keep.
- **Temperature intent** — 0 for classify/QA/digest, 0.3 for drafting is correct; only the harness *default* (0.2) changes, not the explicit per-call values.
- **Hybrid FTS+vec RRF retrieval** and `bge-small-en-v1.5` choice — sound; just add the missing prefixes, don't swap the model.
- **`parseCitations` in-range/dedup regex** — keep; only add the out-of-range *detection+logging* alongside it.

Relevant files: `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/labeling/labeler.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/nlquery/query-service.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/catchup/catchup-service.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/replies/smart-reply-service.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/ai/cloud-provider.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/ai/ollama-client.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/search/embedding-indexer.ts`, `/Users/ahmedelhanafy/Documents/Dev/AI Apps/email-ai/src/main/search/search-service.ts`.