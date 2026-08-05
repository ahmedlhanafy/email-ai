// src/main/agent/tools/ui-validate.ts — the zod schema mirroring the UiBlock union (the renderer-
// agnostic DSL contract in @shared/domain/ui-dsl) plus the grounding validator. The `present` tool and
// the runtime use these to (1) reject malformed model output and (2) enforce the grounding rule: every
// thread/message id a block references MUST resolve against the local repos; UiActions and items whose
// required id is unknown are DROPPED, and blocks that become empty as a result are skipped (null).
import { z } from 'zod'
import { asThreadId, asMessageId } from '@shared/domain/ids'
import type { AccountId } from '@shared/domain/ids'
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

const emailListItemSchema = z.object({
  threadId: z.string(),
  messageId: z.string().optional(),
  from: z.string(),
  subject: z.string(),
  date: z.number(),
  snippet: z.string().optional(),
  badge: z.string().optional(),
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
      type: z.literal('email_list'),
      title: z.string().optional(),
      items: z.array(emailListItemSchema).min(1).max(20)
    }),
    z.object({
      type: z.literal('checklist'),
      title: z.string().optional(),
      items: z.array(checklistItemSchema),
      bulkActions: z.array(uiActionSchema)
    }),
    z.object({ type: z.literal('button_row'), actions: z.array(uiActionSchema) })
  ])
) as z.ZodType<UiBlock>

/** A block + { blocks } wrapper accepted by the present tool. */
export const presentInputSchema = z.union([
  uiBlockSchema,
  z.object({ blocks: z.array(uiBlockSchema) })
])

function accountAllowed(accountIds: AccountId[] | undefined, accountId: AccountId): boolean {
  return !accountIds?.length || accountIds.includes(accountId)
}

/** Does this threadId resolve to a real local thread in the current account scope? */
function threadExists(repos: Repositories, threadId: string, accountIds?: AccountId[]): boolean {
  try {
    const thread = repos.threads.get(asThreadId(threadId))
    return thread !== null && accountAllowed(accountIds, thread.accountId)
  } catch {
    return false
  }
}

/** Does this messageId resolve to a real local message in the current account scope? */
function messageExists(repos: Repositories, messageId: string, accountIds?: AccountId[]): boolean {
  try {
    const message = repos.messages.get(asMessageId(messageId))
    return message !== null && accountAllowed(accountIds, message.accountId)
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
function urlInMessageBody(
  repos: Repositories,
  messageId: string,
  url: string,
  accountIds?: AccountId[]
): boolean {
  try {
    const msg = repos.messages.get(asMessageId(messageId))
    if (!msg || !accountAllowed(accountIds, msg.accountId)) return false
    const needle = decodeEntities(url).toLowerCase()
    const html = decodeEntities(msg.bodyHtml ?? '').toLowerCase()
    const text = decodeEntities(msg.bodyText ?? '').toLowerCase()
    return html.includes(needle) || text.includes(needle)
  } catch {
    return false
  }
}

/** Does the referenced message carry an attachment with this exact id (backs kind:'calendar')? */
function messageHasAttachment(
  repos: Repositories,
  messageId: string,
  attachmentId: string,
  accountIds?: AccountId[]
): boolean {
  try {
    const msg = repos.messages.get(asMessageId(messageId))
    if (!msg || !accountAllowed(accountIds, msg.accountId)) return false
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
  contextMessageId?: string,
  accountIds?: AccountId[]
): UiAction | null {
  if (action.threadId !== undefined && !threadExists(repos, action.threadId, accountIds)) return null
  if (action.messageId !== undefined && !messageExists(repos, action.messageId, accountIds)) return null

  if (action.kind === 'link') {
    if (!action.url || !/^https?:\/\//i.test(action.url)) return null
    const msgId = action.messageId ?? contextMessageId
    if (!msgId) return null
    if (!urlInMessageBody(repos, msgId, action.url, accountIds)) return null
    return action
  }

  if (action.kind === 'calendar') {
    const attachmentId = action.args?.attachmentId
    if (typeof attachmentId !== 'string') return null
    const msgId = action.messageId ?? contextMessageId
    if (!msgId) return null
    if (!messageHasAttachment(repos, msgId, attachmentId, accountIds)) return null
    return action
  }

  return action
}

/**
 * Walk a UiBlock and enforce grounding. Every threadId/messageId is resolved against the repos:
 *  - UiActions whose threadId/messageId doesn't resolve are dropped.
 *  - email_card / email_list / checklist items whose required threadId doesn't resolve are dropped.
 *  - a block emptied by the above (list with zero items, section with zero children) returns null
 *    so the caller skips it.
 * `depth` caps section recursion at MAX_SECTION_DEPTH (deeper sections are dropped). Returns the
 * cleaned block, or null if it should be skipped entirely.
 */
export function groundBlocks(
  block: UiBlock,
  repos: Repositories,
  accountIds?: AccountId[],
  depth = 0
): UiBlock | null {
  switch (block.type) {
    case 'markdown':
    case 'stat':
      return block

    case 'button_row': {
      const actions = block.actions
        .map((a) => groundAction(repos, a, undefined, accountIds))
        .filter((a): a is UiAction => a !== null)
      if (actions.length === 0) return null
      return { ...block, actions }
    }

    case 'email_card': {
      // An email_card is anchored to a real thread; if the thread is unknown, drop the whole card.
      if (!threadExists(repos, block.threadId, accountIds)) return null
      // Resolve the card's grounding messageId once; drop it from the card if it doesn't resolve.
      let cardMessageId = block.messageId
      if (cardMessageId !== undefined && !messageExists(repos, cardMessageId, accountIds)) {
        const { messageId: _drop, ...rest } = block
        block = rest
        cardMessageId = undefined
      }
      // Per-card link/calendar actions inherit the card's messageId as their grounding context.
      const actions = block.actions
        ? block.actions
            .map((a) => groundAction(repos, a, cardMessageId, accountIds))
            .filter((a): a is UiAction => a !== null)
        : undefined
      return actions ? { ...block, actions } : block
    }

    case 'email_list': {
      const items = block.items.flatMap((item) => {
        const thread = repos.threads.get(item.threadId)
        if (!thread || !accountAllowed(accountIds, thread.accountId)) return []

        const requestedMessage = item.messageId ? repos.messages.get(item.messageId) : null
        const scopedRequestedMessage =
          requestedMessage &&
          requestedMessage.threadId === item.threadId &&
          accountAllowed(accountIds, requestedMessage.accountId)
            ? requestedMessage
            : null
        const displayMessage =
          scopedRequestedMessage ?? repos.messages.listByThread(item.threadId, accountIds).at(-1) ?? null
        const messageId = displayMessage?.id

        const actions = item.actions
          ?.map((action) => {
            if (action.messageId) {
              const actionMessage = repos.messages.get(action.messageId)
              if (!actionMessage || actionMessage.threadId !== item.threadId) return null
            }
            const anchoredAction: UiAction = {
              ...action,
              threadId: item.threadId,
              ...(action.messageId || !messageId ? {} : { messageId })
            }
            return groundAction(repos, anchoredAction, messageId, accountIds)
          })
          .filter((action): action is UiAction => action !== null)

        const from = displayMessage
          ? displayMessage.from.name || displayMessage.from.email
          : thread.participants[0]?.name || thread.participants[0]?.email || 'Unknown sender'
        return [
          {
            ...item,
            ...(messageId ? { messageId } : { messageId: undefined }),
            from,
            subject: displayMessage?.subject || thread.subject,
            date: displayMessage?.date ?? thread.lastDate,
            snippet: displayMessage?.snippet || thread.snippet || undefined,
            ...(actions ? { actions } : {})
          }
        ]
      })
      if (items.length === 0) return null
      return { ...block, items }
    }

    case 'checklist': {
      // Drop any item whose required threadId (or present messageId) doesn't resolve.
      const items = block.items.filter((it) => {
        if (it.threadId !== undefined && !threadExists(repos, it.threadId, accountIds)) return false
        if (it.messageId !== undefined && !messageExists(repos, it.messageId, accountIds)) return false
        return true
      })
      if (items.length === 0) return null
      const bulkActions = block.bulkActions
        .map((a) => groundAction(repos, a, undefined, accountIds))
        .filter((a): a is UiAction => a !== null)
      return { ...block, items, bulkActions }
    }

    case 'section': {
      if (depth >= MAX_SECTION_DEPTH) return null
      const children = block.children
        .map((child) => groundBlocks(child, repos, accountIds, depth + 1))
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
