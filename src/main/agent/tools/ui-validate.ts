// src/main/agent/tools/ui-validate.ts — the zod schema mirroring the UiBlock union (the renderer-
// agnostic DSL contract in @shared/domain/ui-dsl) plus the grounding validator. The `present` tool and
// the runtime use these to (1) reject malformed model output and (2) enforce the grounding rule: every
// thread/message id a block references MUST resolve against the local repos; UiActions and items whose
// required id is unknown are DROPPED, and blocks that become empty as a result are skipped (null).
import { z } from 'zod'
import { asThreadId, asMessageId } from '@shared/domain/ids'
import type { UiAction, UiBlock } from '@shared/domain/ui-dsl'
import type { Repositories } from '../../storage/repositories'

/** Max section nesting we validate/ground; deeper children are dropped (bounds adversarial input). */
const MAX_SECTION_DEPTH = 3

const uiActionKindSchema = z.enum([
  'open',
  'archive',
  'snooze',
  'reply',
  'unsubscribe',
  'tool',
  'link',
  'calendar'
])

const uiActionSchema: z.ZodType<UiAction> = z.object({
  kind: uiActionKindSchema,
  label: z.string(),
  threadId: z.string().optional(),
  messageId: z.string().optional(),
  untilMs: z.number().optional(),
  body: z.string().optional(),
  sender: z.string().optional(),
  tool: z.string().optional(),
  args: z.record(z.unknown()).optional(),
  url: z.string().optional()
}) as unknown as z.ZodType<UiAction>

const checklistItemSchema = z.object({
  id: z.string(),
  primary: z.string(),
  secondary: z.string().optional(),
  meta: z.string().optional(),
  threadId: z.string().optional(),
  messageId: z.string().optional(),
  defaultSelected: z.boolean().optional()
})

const swipeCardSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  messageId: z.string().optional(),
  subject: z.string(),
  from: z.string(),
  date: z.number(),
  snippet: z.string().optional(),
  actions: z.array(uiActionSchema).optional()
})

// The UiBlock union is recursive (section.children), so the schema is declared lazily. The cast keeps
// the inferred type aligned with the hand-written UiBlock union from the shared contract.
export const uiBlockSchema: z.ZodType<UiBlock> = z.lazy(() =>
  z.union([
    z.object({
      type: z.literal('section'),
      title: z.string(),
      children: z.array(uiBlockSchema)
    }),
    z.object({ type: z.literal('markdown'), text: z.string() }),
    z.object({ type: z.literal('stat'), label: z.string(), value: z.string() }),
    z.object({
      type: z.literal('email_card'),
      threadId: z.string(),
      messageId: z.string().optional(),
      subject: z.string(),
      from: z.string(),
      date: z.number(),
      snippet: z.string().optional(),
      actions: z.array(uiActionSchema).optional()
    }),
    z.object({
      type: z.literal('checklist'),
      title: z.string().optional(),
      items: z.array(checklistItemSchema),
      bulkActions: z.array(uiActionSchema)
    }),
    z.object({
      type: z.literal('swipeable_cards'),
      title: z.string().optional(),
      cards: z.array(swipeCardSchema)
    }),
    z.object({ type: z.literal('button_row'), actions: z.array(uiActionSchema) })
  ])
) as z.ZodType<UiBlock>

/** A block + { blocks } wrapper accepted by the present tool. */
export const presentInputSchema = z.union([
  uiBlockSchema,
  z.object({ blocks: z.array(uiBlockSchema) })
])

/** Does this threadId resolve to a real local thread? */
function threadExists(repos: Repositories, threadId: string): boolean {
  try {
    return repos.threads.get(asThreadId(threadId)) !== null
  } catch {
    return false
  }
}

/** Does this messageId resolve to a real local message? */
function messageExists(repos: Repositories, messageId: string): boolean {
  try {
    return repos.messages.get(asMessageId(messageId)) !== null
  } catch {
    return false
  }
}

/** Decode the few HTML entities that appear in scraped hrefs so the url comparison is apples-to-apples. */
function decodeEntities(s: string): string {
  return s.replace(/&amp;/gi, '&').replace(/&#38;/g, '&').replace(/&#x26;/gi, '&')
}

/**
 * Anti-phishing check for a kind:'link': the (entity-decoded) url MUST literally appear in the
 * referenced message's bodyHtml or bodyText (case-insensitive). A fabricated url is dropped, exactly
 * like an unresolvable thread/message id. Returns false if the message is missing or the url is absent.
 */
function urlInMessageBody(repos: Repositories, messageId: string, url: string): boolean {
  try {
    const msg = repos.messages.get(asMessageId(messageId))
    if (!msg) return false
    const needle = decodeEntities(url).toLowerCase()
    const html = decodeEntities(msg.bodyHtml ?? '').toLowerCase()
    const text = decodeEntities(msg.bodyText ?? '').toLowerCase()
    return html.includes(needle) || text.includes(needle)
  } catch {
    return false
  }
}

/** Does the referenced message carry an attachment with this exact id (backs kind:'calendar')? */
function messageHasAttachment(repos: Repositories, messageId: string, attachmentId: string): boolean {
  try {
    const msg = repos.messages.get(asMessageId(messageId))
    if (!msg) return false
    return msg.attachments.some((a) => a.id === attachmentId)
  } catch {
    return false
  }
}

/**
 * Ground a UiAction: a triage/open/reply action carries a threadId that MUST resolve, else the action
 * is dropped (returns null). A `tool` action with neither id is left as-is (it routes by tool name).
 * Any messageId present must also resolve. `contextMessageId` is the anchoring message (e.g. an
 * email_card's messageId) that link/calendar actions inherit when they don't carry their own messageId.
 *  - kind:'link': require an http(s) `url` and a resolvable message (action.messageId ?? contextMessageId)
 *    whose body literally contains that url — otherwise DROP (we cannot prove the url is real).
 *  - kind:'calendar': require a resolvable message that owns an attachment === args.attachmentId, else DROP.
 * Returns the action if it survives, or null to drop it.
 */
function groundAction(
  repos: Repositories,
  action: UiAction,
  contextMessageId?: string
): UiAction | null {
  if (action.threadId !== undefined && !threadExists(repos, action.threadId)) return null
  if (action.messageId !== undefined && !messageExists(repos, action.messageId)) return null

  if (action.kind === 'link') {
    if (!action.url || !/^https?:\/\//i.test(action.url)) return null
    const msgId = action.messageId ?? contextMessageId
    if (!msgId) return null
    if (!urlInMessageBody(repos, msgId, action.url)) return null
    return action
  }

  if (action.kind === 'calendar') {
    const attachmentId = action.args?.attachmentId
    if (typeof attachmentId !== 'string') return null
    const msgId = action.messageId ?? contextMessageId
    if (!msgId) return null
    if (!messageHasAttachment(repos, msgId, attachmentId)) return null
    return action
  }

  return action
}

/**
 * Walk a UiBlock and enforce grounding. Every threadId/messageId is resolved against the repos:
 *  - UiActions whose threadId/messageId doesn't resolve are dropped.
 *  - email_card / checklist items whose required threadId doesn't resolve are dropped.
 *  - a block emptied by the above (checklist with zero items, section with zero children) returns null
 *    so the caller skips it.
 * `depth` caps section recursion at MAX_SECTION_DEPTH (deeper sections are dropped). Returns the
 * cleaned block, or null if it should be skipped entirely.
 */
export function groundBlocks(block: UiBlock, repos: Repositories, depth = 0): UiBlock | null {
  switch (block.type) {
    case 'markdown':
    case 'stat':
      return block

    case 'button_row': {
      const actions = block.actions
        .map((a) => groundAction(repos, a))
        .filter((a): a is UiAction => a !== null)
      if (actions.length === 0) return null
      return { ...block, actions }
    }

    case 'email_card': {
      // An email_card is anchored to a real thread; if the thread is unknown, drop the whole card.
      if (!threadExists(repos, block.threadId)) return null
      // Resolve the card's grounding messageId once; drop it from the card if it doesn't resolve.
      let cardMessageId = block.messageId
      if (cardMessageId !== undefined && !messageExists(repos, cardMessageId)) {
        const { messageId: _drop, ...rest } = block
        block = rest
        cardMessageId = undefined
      }
      // Per-card link/calendar actions inherit the card's messageId as their grounding context.
      const actions = block.actions
        ? block.actions
            .map((a) => groundAction(repos, a, cardMessageId))
            .filter((a): a is UiAction => a !== null)
        : undefined
      return actions ? { ...block, actions } : block
    }

    case 'checklist': {
      // Drop any item whose required threadId (or present messageId) doesn't resolve.
      const items = block.items.filter((it) => {
        if (it.threadId !== undefined && !threadExists(repos, it.threadId)) return false
        if (it.messageId !== undefined && !messageExists(repos, it.messageId)) return false
        return true
      })
      if (items.length === 0) return null
      const bulkActions = block.bulkActions
        .map((a) => groundAction(repos, a))
        .filter((a): a is UiAction => a !== null)
      return { ...block, items, bulkActions }
    }

    case 'swipeable_cards': {
      // Each card is anchored to a real thread; per card, mirror the email_card grounding.
      const cards = block.cards
        .filter((c) => threadExists(repos, c.threadId))
        .map((c) => {
          // Drop a card's messageId if it doesn't resolve, then ground its per-card actions.
          if (c.messageId !== undefined && !messageExists(repos, c.messageId)) {
            const { messageId: _drop, ...rest } = c
            c = rest
          }
          // Per-card link/calendar actions inherit the card's messageId as their grounding context.
          const actions = c.actions
            ? c.actions
                .map((a) => groundAction(repos, a, c.messageId))
                .filter((a): a is UiAction => a !== null)
            : undefined
          return actions ? { ...c, actions } : c
        })
      // If every card was anchored to an unknown thread, skip the whole block.
      if (cards.length === 0) return null
      return { ...block, cards }
    }

    case 'section': {
      if (depth >= MAX_SECTION_DEPTH) return null
      const children = block.children
        .map((child) => groundBlocks(child, repos, depth + 1))
        .filter((c): c is UiBlock => c !== null)
      if (children.length === 0) return null
      return { ...block, children }
    }

    default: {
      // Exhaustiveness guard: an unknown/future block type is skipped rather than emitted unvalidated.
      return null
    }
  }
}
