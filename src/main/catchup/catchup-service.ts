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
              'You write a concise "catch me up" email digest. You are given email groups, each ' +
              'with a key and a few messages (subject, sender, snippet). Respond ONLY with JSON ' +
              '{"summary": <string>, "groups": [{"key": <string>, "summary": <string>}]}. ' +
              '"summary" is ONE opinionated headline sentence about what matters most across all ' +
              'groups. Each group "summary" is ONE specific line about that group (name people/' +
              'topics, not just a count). Use the exact group keys provided: ' +
              keys.join(', ') +
              '. Be specific and brief. No markdown, no preamble.'
          },
          {
            role: 'user',
            content: `Window: last ${windowHours}h. ${newCount} new messages, ${actionCount} need action.\n\n${JSON.stringify(
              context
            )}`
          }
        ],
        { json: true, temperature: 0 }
      )
      const parsed = llmDigestSchema.safeParse(JSON.parse(out))
      if (parsed.success) return parsed.data
      this.log.warn('LLM digest failed validation; using extractive summaries')
    } catch (e) {
      if (e instanceof NoChatBackendError) this.log.warn('no chat backend; using extractive digest')
      else this.log.warn('LLM digest error; using extractive summaries', e)
    }
    return null
  }
}
