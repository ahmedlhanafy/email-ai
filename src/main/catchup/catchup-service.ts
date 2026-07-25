import { z } from 'zod'
import type { AccountId } from '@shared/domain/ids'
import type { Digest, DigestGroup, DigestItem } from '@shared/domain/digest'
import type { Repositories } from '../storage/repositories'
import type { AIService } from '../ai/types'
import { NoChatBackendError } from '../ai/types'
import type { Logger } from '../core/logger'

const GROUP_ORDER = ['Action needed', 'Awaiting reply', 'Meeting', 'Receipt', 'Newsletter', 'Social', 'FYI']

/** Cap how much context we hand the LLM so a single call stays responsive. */
const MAX_GROUPS_TO_LLM = 8
const MAX_ITEMS_PER_GROUP = 6
const SNIPPET_CAP = 200

const llmDigestSchema = z.object({
  summary: z.string().min(1),
  groups: z.array(
    z.object({
      key: z.string().min(1),
      summary: z.string().min(1)
    })
  )
})

/**
 * "Catch me up" — a digest of what changed since the user last checked, grouped by AI intent.
 * Baseline groups + counts here; one LLM call (Ollama, JSON output, zod-validated) enriches each
 * group with a one-line summary and an opinionated headline, with an extractive fallback when
 * Ollama is unavailable or returns invalid output.
 *
 * DORMANT: this implementation is intentionally not constructed in AppContainer or exposed over IPC
 * while there is no product UI for it. Keep the isolated self-test coverage, but do not restore runtime
 * wiring until a renderer surface is designed.
 */
export class CatchMeUpService {
  constructor(
    private repos: Repositories,
    private ai: AIService,
    private log: Logger
  ) {}

  async getDigest(opts: { accountIds?: AccountId[]; sinceHours?: number }): Promise<Digest> {
    const windowHours = opts.sinceHours ?? 24
    const since = Date.now() - windowHours * 3600_000
    const threads = this.repos.threads.list({ accountIds: opts.accountIds, limit: 300 })

    const items: DigestItem[] = []
    for (const t of threads) {
      for (const m of this.repos.messages.listByThread(t.id)) {
        if (m.date < since) continue
        items.push({
          messageId: m.id,
          threadId: m.threadId,
          subject: m.subject,
          from: m.from.name ?? m.from.email,
          snippet: m.snippet,
          label: m.labels.find((l) => l.source === 'ai')?.name ?? null,
          date: m.date
        })
      }
    }

    const byLabel = new Map<string, DigestItem[]>()
    for (const it of items) {
      const key = it.label ?? 'FYI'
      if (!byLabel.has(key)) byLabel.set(key, [])
      byLabel.get(key)!.push(it)
    }

    const groups: DigestGroup[] = [...byLabel.entries()]
      .sort((a, b) => {
        const ia = GROUP_ORDER.indexOf(a[0])
        const ib = GROUP_ORDER.indexOf(b[0])
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib)
      })
      .map(([key, its]) => ({
        key,
        title: key,
        summary: `${its.length} message${its.length === 1 ? '' : 's'}`,
        items: its.sort((a, b) => b.date - a.date)
      }))

    const actionCount = byLabel.get('Action needed')?.length ?? 0
    const extractiveSummary = `${items.length} new in the last ${windowHours}h — ${actionCount} need action.`

    let summary = extractiveSummary
    let usedLLM = false

    if (items.length > 0) {
      const llm = await this.summarize(groups, windowHours, items.length, actionCount)
      if (llm) {
        summary = llm.summary
        for (const g of groups) {
          const found = llm.groups.find((x) => x.key === g.key)
          if (found) g.summary = found.summary
        }
        usedLLM = true
      }
    }

    return {
      generatedAt: Date.now(),
      windowHours,
      summary,
      newCount: items.length,
      actionCount,
      groups,
      usedLLM
    }
  }

  /**
   * One LLM call that turns the grouped items into an opinionated headline plus a one-line summary
   * per group. Returns null on NoChatBackendError, any error, or invalid output so the caller keeps
   * its deterministic extractive summaries.
   */
  private async summarize(
    groups: DigestGroup[],
    windowHours: number,
    newCount: number,
    actionCount: number
  ): Promise<{ summary: string; groups: { key: string; summary: string }[] } | null> {
    const context = groups.slice(0, MAX_GROUPS_TO_LLM).map((g) => ({
      key: g.key,
      count: g.items.length,
      items: g.items.slice(0, MAX_ITEMS_PER_GROUP).map((it) => ({
        subject: it.subject,
        from: it.from,
        snippet: it.snippet.slice(0, SNIPPET_CAP)
      }))
    }))
    const keys = context.map((g) => g.key)

    try {
      const out = await this.ai.chat(
        [
          {
            role: 'system',
            content:
              'You write a concise "catch me up" email digest. You are given email groups, each with a key and a few sample messages (subject, sender, snippet).\n\n' +
              'Respond ONLY with JSON, no markdown, no preamble:\n' +
              '{"summary": "<one headline sentence>", "groups": [{"key": "<exact key>", "summary": "<one specific line>"}]}\n\n' +
              '- "summary": a 2-3 sentence editorial "morning brief" lede in a calm, concrete voice. Open with the volume, then call out what needs attention — who is waiting, what is urgent, any deadline. e.g. "Ten messages arrived overnight. Two people are waiting on a reply and two carry real action items, including Priya\'s roadmap sign-off due Thursday. Nothing else is on fire."\n' +
              '- Each group "summary": ONE factual line naming SPECIFIC people/topics, never a bare count. e.g. "Sarah waiting on Q3 budget sign-off, James needs deploy approval." Avoid "multiple items" / "various messages."\n' +
              '- You MUST output a summary for EACH of these EXACT keys (no omissions, no new keys): ' +
              keys.join(', ') +
              '.\n' +
              '- Do not invent people or topics not in the messages. Be specific and brief.'
          },
          {
            role: 'user',
            content: `Window: last ${windowHours}h. ${newCount} new messages, ${actionCount} need action.\n\n${JSON.stringify(
              context
            )}`
          }
        ],
        { json: true, temperature: 0, maxTokens: 320, role: 'agent', feature: 'catchup' }
      )
      const parsed = llmDigestSchema.safeParse(JSON.parse(out))
      if (parsed.success) {
        // Partial merge: keep the LLM headline lede + whatever group summaries it returned; any groups
        // it omitted (small local models routinely skip sparse groups) simply keep their extractive
        // one-liner via the caller's per-group merge. Far better than discarding the whole digest — and
        // its headline, which is the brief's lede — over a few missing keys.
        const returnedKeys = new Set(parsed.data.groups.map((g) => g.key))
        const missing = keys.filter((k) => !returnedKeys.has(k))
        if (missing.length > 0) {
          this.log.debug(
            `LLM digest omitted ${missing.length}/${keys.length} group keys ${JSON.stringify(missing)}; keeping extractive for those`
          )
        }
        return parsed.data
      }
      this.log.warn(
        `LLM digest failed validation; using extractive summaries. error=${parsed.error.message} raw=${out}`
      )
    } catch (e) {
      if (e instanceof NoChatBackendError) this.log.warn('no chat backend; using extractive digest')
      else this.log.warn('LLM digest error; using extractive summaries', e)
    }
    return null
  }
}
