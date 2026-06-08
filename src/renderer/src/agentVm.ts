// src/renderer/src/agentVm.ts — renderer view-model for an agentic Companion run.
import type { AgentCitation, AgentToolName, AgentEvent } from '@shared/domain/agent'
import type { AgentId } from '@shared/domain/agent-def'
import type { UiBlock } from '@shared/domain/ui-dsl'
import type { ThreadId } from '@shared/domain/ids'

/** A single rendered row in the agent's step timeline (a discriminated view of an AgentEvent). */
export type AgentStepVM =
  | {
      kind: 'user'
      id: string
      text: string
    }
  | {
      kind: 'narration'
      id: string
      text: string
    }
  | {
      kind: 'tool'
      id: string
      callId: string
      tool: AgentToolName
      label: string
      status: 'running' | 'done'
      summary?: string
      citations?: AgentCitation[]
    }
  | {
      kind: 'proposal'
      id: string
      actionId: string
      tool: AgentToolName
      label: string
      detail: string
      input: Record<string, unknown>
      status: 'awaiting' | 'approved' | 'skipped'
      resultSummary?: string
    }
  | {
      kind: 'draft'
      id: string
      threadId: ThreadId
      subject: string
      body: string
    }
  | {
      kind: 'ui'
      id: string
      agentId?: AgentId
      block: UiBlock
    }
  | {
      kind: 'ask'
      id: string
      askId: string
      question: string
      suggestions?: string[]
      status: 'awaiting' | 'answered'
      /** The user's reply, once given (drives the answered rendering). */
      answer?: string
    }
  | {
      kind: 'delegation'
      id: string
      agentId: AgentId
      label: string
      status: 'running' | 'done'
      /** Steps emitted by the sub-agent while this delegation is open, reduced recursively. */
      steps: AgentStepVM[]
    }

/** The full state of one agentic Companion run, reduced from the streamed AgentEvents. */
export interface AgentRun {
  id: string
  goal: string
  status: 'running' | 'awaiting' | 'awaiting_input' | 'done' | 'error' | 'unavailable'
  /** The agent's running prose, accumulated across narration deltas. */
  narration: string
  steps: AgentStepVM[]
  drafts: { threadId: ThreadId; subject: string; body: string }[]
  summary: string | null
  citations: AgentCitation[]
}

/** Merge agent citations, de-duping by messageId and preserving first-seen order. */
function mergeCitations(prev: AgentCitation[], next: AgentCitation[]): AgentCitation[] {
  const seen = new Set(prev.map((c) => c.messageId))
  const out = [...prev]
  for (const c of next) {
    if (!seen.has(c.messageId)) {
      seen.add(c.messageId)
      out.push(c)
    }
  }
  return out
}

/**
 * The currently-open (status:'running') delegation step at the top level, if any. Child-stamped
 * events route their steps into this delegation's nested steps[] until it ends. Only one delegation
 * is open at a time per nesting level; grandchildren keep their grandchild agentId (stampAgent is
 * set-once in main), so a child opening its own delegation nests one level deeper recursively.
 */
function openDelegation(
  steps: AgentStepVM[],
  agentId: AgentId | undefined
): Extract<AgentStepVM, { kind: 'delegation' }> | undefined {
  if (!agentId) return undefined
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i]
    if (st.kind === 'delegation' && st.status === 'running' && st.agentId === agentId) return st
  }
  return undefined
}

/**
 * Immutably append `step` to the right list: if `agentId` matches an OPEN delegation step, into that
 * delegation's nested steps[] (recursing so a grandchild nests inside the child); else the top level.
 */
function appendStep(steps: AgentStepVM[], step: AgentStepVM, agentId?: AgentId): AgentStepVM[] {
  const target = openDelegation(steps, agentId)
  if (!target) return [...steps, step]
  return steps.map((st) =>
    st === target ? { ...target, steps: appendStep(target.steps, step, agentId) } : st
  )
}

/** Map every step (recursing into delegation steps' nested steps) through `fn`. */
export function mapSteps(steps: AgentStepVM[], fn: (st: AgentStepVM) => AgentStepVM): AgentStepVM[] {
  return steps.map((st) => {
    const mapped = fn(st)
    if (mapped.kind === 'delegation') {
      return { ...mapped, steps: mapSteps(mapped.steps, fn) }
    }
    return mapped
  })
}

/** Find a step (recursing into delegations) matching `pred`. */
export function findStep(
  steps: AgentStepVM[],
  pred: (st: AgentStepVM) => boolean
): AgentStepVM | undefined {
  for (const st of steps) {
    if (pred(st)) return st
    if (st.kind === 'delegation') {
      const hit = findStep(st.steps, pred)
      if (hit) return hit
    }
  }
  return undefined
}

/**
 * Pure fold of ONE AgentEvent into an AgentRun, returning the next AgentRun. This is the single source
 * of truth for the streamed-event → workspace reduction: live streaming (onAgentEvent) and history
 * replay (reduceAgentEvents) both delegate here so the two paths stay byte-for-byte identical. It is
 * intentionally side-effect-free — the only non-AgentRun concern (surfacing cited threads) is handled
 * by the caller, which can read `event.citations` directly. `mkId` supplies step ids (crypto.randomUUID
 * live; a deterministic counter is fine for replay).
 */
export function foldAgentEvent(run: AgentRun, event: AgentEvent, mkId: () => string): AgentRun {
  switch (event.type) {
    case 'user': {
      // A follow-up turn's user message, emitted at the start of continuation runs so it renders
      // inline above that turn's steps (the first turn's goal renders from run.goal, no 'user' event).
      return { ...run, steps: appendStep(run.steps, { kind: 'user', id: mkId(), text: event.text }, event.agentId) }
    }
    case 'narration': {
      // Accumulate prose, and keep a trailing narration step so it renders inline in order. The
      // trailing step lives in whichever list this event routes to (an open delegation, or top).
      const narration = run.narration + event.delta
      const target = openDelegation(run.steps, event.agentId)
      const list = target ? target.steps : run.steps
      const last = list[list.length - 1]
      let steps: AgentStepVM[]
      if (last && last.kind === 'narration') {
        const merged = { ...last, text: last.text + event.delta }
        const newList = [...list.slice(0, -1), merged]
        steps = target
          ? run.steps.map((st) => (st === target ? { ...target, steps: newList } : st))
          : newList
      } else {
        steps = appendStep(run.steps, { kind: 'narration', id: mkId(), text: event.delta }, event.agentId)
      }
      return { ...run, narration, steps }
    }
    case 'tool_call': {
      const step: AgentStepVM = {
        kind: 'tool',
        id: mkId(),
        callId: event.callId,
        tool: event.tool,
        label: event.label,
        status: 'running'
      }
      return { ...run, steps: appendStep(run.steps, step, event.agentId) }
    }
    case 'observation': {
      const citations = mergeCitations(run.citations, event.citations)
      const steps = mapSteps(run.steps, (st) =>
        st.kind === 'tool' && st.callId === event.callId
          ? { ...st, status: 'done' as const, summary: event.summary, citations: event.citations }
          : st
      )
      return { ...run, steps, citations }
    }
    case 'proposal': {
      const a = event.action
      const step: AgentStepVM = {
        kind: 'proposal',
        id: mkId(),
        actionId: a.actionId,
        tool: a.tool,
        label: a.label,
        detail: a.detail,
        input: a.input,
        status: 'awaiting'
      }
      return { ...run, status: 'awaiting', steps: appendStep(run.steps, step, event.agentId) }
    }
    case 'action_result': {
      const steps = mapSteps(run.steps, (st) =>
        st.kind === 'proposal' && st.actionId === event.actionId
          ? {
              ...st,
              status: event.skipped ? ('skipped' as const) : ('approved' as const),
              resultSummary: event.summary
            }
          : st
      )
      // Resume the agent loop after a resolved proposal.
      const status = run.status === 'awaiting' ? 'running' : run.status
      return { ...run, status, steps }
    }
    case 'draft': {
      const draft = { threadId: event.threadId, subject: event.subject, body: event.body }
      const step: AgentStepVM = {
        kind: 'draft',
        id: mkId(),
        threadId: event.threadId,
        subject: event.subject,
        body: event.body
      }
      return {
        ...run,
        drafts: [...run.drafts, draft],
        steps: appendStep(run.steps, step, event.agentId)
      }
    }
    case 'final': {
      const citations = mergeCitations(run.citations, event.citations)
      // The final turn's text streamed as a trailing narration step AND returns as the summary; drop
      // that duplicate so the same prose doesn't render both inline and in the summary block.
      const steps = [...run.steps]
      const last = steps[steps.length - 1]
      if (last && last.kind === 'narration' && last.text.trim() === event.summary.trim()) {
        steps.pop()
      }
      return { ...run, status: 'done', summary: event.summary, citations, steps }
    }
    case 'error': {
      return { ...run, status: 'error', summary: event.message }
    }
    case 'unavailable': {
      return { ...run, status: 'unavailable' }
    }
    case 'ui': {
      const step: AgentStepVM = {
        kind: 'ui',
        id: mkId(),
        agentId: event.agentId,
        block: event.block
      }
      return { ...run, steps: appendStep(run.steps, step, event.agentId) }
    }
    case 'ask': {
      // The agent paused to ask a clarifying question: render it and flip the run to 'awaiting_input'
      // so the composer routes the next reply to agent:answer (resuming this run) rather than starting
      // a fresh one. The reply also flips this step to 'answered' (store.answerAgentAsk).
      const step: AgentStepVM = {
        kind: 'ask',
        id: mkId(),
        askId: event.askId,
        question: event.question,
        ...(event.suggestions ? { suggestions: event.suggestions } : {}),
        status: 'awaiting'
      }
      return { ...run, status: 'awaiting_input', steps: appendStep(run.steps, step, event.agentId) }
    }
    case 'delegation_start': {
      // Open a nested section for the sub-agent. Route under a parent delegation if one is already
      // open (grandchild nesting); else at the top level. Keyed by the child's own agentId, which
      // every subsequent child-stamped event carries so its steps land inside this section.
      const step: AgentStepVM = {
        kind: 'delegation',
        id: mkId(),
        agentId: event.agentId,
        label: event.label,
        status: 'running',
        steps: []
      }
      return { ...run, steps: appendStep(run.steps, step, event.parentAgentId) }
    }
    case 'delegation_end': {
      const steps = mapSteps(run.steps, (st) =>
        st.kind === 'delegation' && st.agentId === event.agentId && st.status === 'running'
          ? { ...st, status: 'done' as const }
          : st
      )
      return { ...run, steps }
    }
    default:
      return run
  }
}

/**
 * Fold a whole persisted transcript (AgentEvent[]) into a complete AgentRun for history replay, reusing
 * the exact same per-event reduction as live streaming (foldAgentEvent). Step ids are assigned from a
 * deterministic counter (stable across renders; collision-free within the run). The run id is a fresh
 * uuid; `status` settles to whatever the transcript's terminal event implies (a transcript that never
 * reached final/error/unavailable stays 'running'/'awaiting' as recorded — a past awaiting proposal
 * renders as awaiting but is harmless on a non-live run).
 */
export function reduceAgentEvents(goal: string, events: AgentEvent[]): AgentRun {
  let n = 0
  const mkId = (): string => `replay-${n++}`
  let run: AgentRun = {
    id: crypto.randomUUID(),
    goal,
    status: 'running',
    narration: '',
    steps: [],
    drafts: [],
    summary: null,
    citations: []
  }
  for (const event of events) run = foldAgentEvent(run, event, mkId)
  return run
}
