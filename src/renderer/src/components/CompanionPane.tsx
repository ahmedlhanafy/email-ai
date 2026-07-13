import { Fragment, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store'
import { AiEmptyState } from './AiEmptyState'
import { relTime } from './util'
import type { AgentCitation } from '@shared/domain/agent'
import type { ThreadId } from '@shared/domain/ids'
import type { AgentStepVM } from '../agentVm'
import { findStep } from '../agentVm'
import { UiBlockRenderer } from './UiBlockRenderer'

/**
 * Make agent-authored text presentable: strip any leaked thread/message ids (26-char ULIDs, whether
 * bracketed, backticked, or bare), drop markdown noise (backticks, **bold** markers), and normalize
 * "- "/"* " bullets to "• ". The model is also instructed not to emit ids/markdown, but this is the
 * belt-and-suspenders so the surface always reads like prose. Rendered with white-space: pre-wrap so
 * the remaining line breaks + bullets lay out cleanly.
 */
export function cleanAgentText(s: string): string {
  return s
    .replace(/\[\s*`?[0-9][0-9A-Z]{25}`?\s*\]/g, '') // [ULID] / [ `ULID` ]
    .replace(/`+\s*[0-9][0-9A-Z]{25}\s*`+/g, '') // `ULID`
    .replace(/\b[0-9][0-9A-Z]{25}\b/g, '') // bare ULID
    .replace(/`+/g, '') // stray backticks
    .replace(/\*\*([^*]+)\*\*/g, '$1') // drop bold markers, keep text
    .replace(/^[ \t]*[-*]\s+/gm, '• ') // markdown bullets → •
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([.,;:])/g, '$1') // tidy spacing left by stripping
    .replace(/\(\s*\)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Quick-start tasks the user can hand the agent in one tap. */
const QUICK_TASKS = [
  'Catch me up on what I missed',
  'What needs me today?',
  'Triage my newsletters',
  'Draft replies to everyone waiting on me'
]

/** Three hours, in ms — the default Snooze window offered on an email card. */
const SNOOZE_MS = 3 * 3600_000

/** The inline AI breakdown for one surfaced thread (TL;DR / key points / asks / deadlines / reply). */
function Decomposition({ threadId }: { threadId: ThreadId }): JSX.Element {
  const entry = useStore((s) => s.decompositions[threadId])
  const setBriefMode = useStore((s) => s.setBriefMode)
  const setCompanionFull = useStore((s) => s.setCompanionFull)
  const openCompose = useStore((s) => s.openCompose)

  if (!entry || entry.loading) {
    return <div className="agent-decomp agent-decomp-loading">Decomposing…</div>
  }
  if (entry.error) {
    return <div className="agent-decomp agent-decomp-error">{entry.error}</div>
  }
  const b = entry.breakdown
  if (!b) return <></>
  // Insert the SAME cleaned text the user sees — never the raw model output (which may carry leaked
  // ids/backticks the card already stripped).
  const reply = cleanAgentText(b.suggestedReply)

  const useReply = (): void => {
    setBriefMode(false)
    setCompanionFull(false)
    openCompose('reply', { threadId, bodyText: reply })
  }

  return (
    <div className="agent-decomp">
      <p className="agent-decomp-tldr">{cleanAgentText(b.tldr)}</p>
      {b.keyPoints.length > 0 ? (
        <div className="agent-decomp-sec">
          <div className="agent-decomp-label">Key points</div>
          <ul className="agent-decomp-list">
            {b.keyPoints.map((p, i) => (
              <li key={i}>{cleanAgentText(p)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {b.asks.length > 0 ? (
        <div className="agent-decomp-sec">
          <div className="agent-decomp-label">They’re asking</div>
          <ul className="agent-decomp-list">
            {b.asks.map((p, i) => (
              <li key={i}>{cleanAgentText(p)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {b.deadlines.length > 0 ? (
        <div className="agent-decomp-sec">
          <div className="agent-decomp-label">Deadlines</div>
          <ul className="agent-decomp-list">
            {b.deadlines.map((p, i) => (
              <li key={i}>{cleanAgentText(p)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {reply ? (
        <div className="agent-decomp-sec agent-decomp-reply">
          <div className="agent-decomp-label">Suggested reply</div>
          <p className="agent-decomp-reply-body">{reply}</p>
          <button type="button" className="btn-reset agent-email-btn" onClick={useReply}>
            Use this reply
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** A rich, actionable card for one surfaced email: sender/subject/snippet + an action row. */
function EmailCard({ citation }: { citation: AgentCitation }): JSX.Element {
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)
  const setBriefMode = useStore((s) => s.setBriefMode)
  const draftReply = useStore((s) => s.draftReply)
  const decomposeEmail = useStore((s) => s.decomposeEmail)
  const archiveThread = useStore((s) => s.archiveThread)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const setCompanionFull = useStore((s) => s.setCompanionFull)
  const [decompOpen, setDecompOpen] = useState(false)

  // Exit Focus AND collapse a full-screen companion so the opened thread / composer is actually visible
  // (an expanded companion floats over the detail pane).
  const reveal = (): void => {
    setBriefMode(false)
    setCompanionFull(false)
  }
  const open = (): void => {
    reveal()
    void openThreadAndSurface(citation.threadId)
  }
  const reply = (): void => {
    reveal()
    void draftReply(citation.threadId)
  }
  const decompose = (): void => {
    void decomposeEmail(citation.threadId)
    setDecompOpen((v) => !v)
  }
  const archive = (): void => {
    void archiveThread(citation.threadId)
  }
  const snooze = (): void => {
    void snoozeThread(citation.threadId, Date.now() + SNOOZE_MS)
  }

  return (
    <div className="agent-email">
      <div className="agent-email-top">
        <span className="agent-email-from">{citation.from}</span>
        <span className="agent-email-time">{relTime(citation.date)}</span>
      </div>
      <div className="agent-email-subj">{citation.subject}</div>
      {citation.snippet ? (
        <p className="agent-email-snippet">{cleanAgentText(citation.snippet)}</p>
      ) : null}
      <div className="agent-email-actions">
        <button type="button" className="btn-reset agent-email-btn" onClick={open}>
          Open
        </button>
        <button type="button" className="btn-reset agent-email-btn" onClick={reply}>
          Reply
        </button>
        <button
          type="button"
          className={'btn-reset agent-email-btn' + (decompOpen ? ' active' : '')}
          onClick={decompose}
          aria-expanded={decompOpen}
        >
          Decompose
        </button>
        <button type="button" className="btn-reset agent-email-btn" onClick={archive}>
          Archive
        </button>
        <button type="button" className="btn-reset agent-email-btn" onClick={snooze}>
          Snooze
        </button>
      </div>
      {decompOpen ? <Decomposition threadId={citation.threadId} /> : null}
    </div>
  )
}

/**
 * Derive a short display name from an AgentCitation.from string ("Name <email>" or a bare email),
 * used as the label on a compact citation chip. Visual truncation is left to CSS (ellipsis + max-width)
 * so the full string stays available for the chip's title tooltip.
 */
function citationName(from: string): string {
  const raw = (from ?? '').trim()
  const named = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  let label: string
  if (named) {
    label = named[1].trim() || named[2].trim()
  } else if (raw.includes('@')) {
    label = raw.split('@')[0]
  } else {
    label = raw
  }
  return label.trim() ? label.trim() : 'Unknown sender'
}

const CITE_POP_WIDTH = 300

interface PopCoords {
  left: number
  top: number
  placement: 'below' | 'above'
}

/**
 * A compact sender-name pill for one cited message. Hovering (or focusing) the pill reveals a floating
 * popover holding the full <EmailCard/> (reused verbatim).
 *
 * The popover is PORTALED to <body> with position:fixed rather than absolutely positioned inside the
 * timeline. Each timeline step carries `animation: cr-rise … both`, and fill-mode:both leaves a
 * persistent stacking context in Blink — so an in-flow absolute popover (any z-index) is trapped below
 * later sibling steps, and the scrolling timeline would also clip it near the viewport edge. Fixed +
 * portal escapes both. A 120ms hide delay plus mouse handlers on the popover itself bridge the chip→card
 * gap so it doesn't flicker. The card only mounts while open.
 */
function CitationChip({ citation }: { citation: AgentCitation }): JSX.Element {
  const [coords, setCoords] = useState<PopCoords | null>(null)
  const wrapRef = useRef<HTMLSpanElement | null>(null)
  const hideTimer = useRef<number | null>(null)
  const open = coords !== null

  const place = (): void => {
    const wrap = wrapRef.current
    if (!wrap) return
    const r = wrap.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(CITE_POP_WIDTH, vw * 0.78)
    // Anchor under the chip's left edge, but clamp so the card never leaves the viewport (8px gutter).
    const left = Math.max(8, Math.min(r.left, vw - width - 8))
    // Flip above when there isn't room below for an approximate card height.
    const below = vh - r.bottom > 190 || r.bottom < vh / 2
    setCoords({ left, top: below ? r.bottom : r.top, placement: below ? 'below' : 'above' })
  }

  const show = (): void => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current)
      hideTimer.current = null
    }
    place()
  }
  const scheduleHide = (): void => {
    hideTimer.current = window.setTimeout(() => setCoords(null), 120)
  }

  // While open, keep the fixed popover pinned to the chip on scroll/resize (closing on a big jump would
  // be jarring mid-hover); capture:true catches the inner timeline scroller, not just window.
  useEffect(() => {
    if (!open) return
    const reposition = (): void => place()
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [open])

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current)
    }
  }, [])

  return (
    <span className="agent-cite-chip-wrap" ref={wrapRef}>
      <button
        type="button"
        className="agent-cite-chip"
        title={citation.from}
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseEnter={show}
        onMouseLeave={scheduleHide}
        onFocus={show}
        onBlur={scheduleHide}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation()
            setCoords(null)
            ;(e.currentTarget as HTMLButtonElement).blur()
          }
        }}
      >
        {citationName(citation.from)}
      </button>
      {coords
        ? createPortal(
            <div
              className={'agent-cite-pop ' + coords.placement}
              role="dialog"
              style={{ left: coords.left, top: coords.top }}
              onMouseEnter={show}
              onMouseLeave={scheduleHide}
            >
              <EmailCard citation={citation} />
            </div>,
            // Portal up to the .companion-tab root (a sibling of the timeline scroller), NOT into the
            // timeline itself — that escapes the per-step stacking context while keeping the card's
            // .companion-tab-scoped styles matching. position:fixed pulls it out of the flex flow so the
            // host's height:100%/display:flex can't stretch it.
            wrapRef.current?.closest('.companion-tab') ?? document.body
          )
        : null}
    </span>
  )
}

type ToolStepVM = Extract<AgentStepVM, { kind: 'tool' }>

/** Strip leaked thread/message ULIDs (and a trailing "to") from a tool label so chips read as prose. */
function cleanToolLabel(s: string): string {
  return s
    .replace(/\s*(?:to\s+)?[`'"]?[0-9][0-9A-Z]{25}[`'"]?/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Plural summaries for a *group* of same-tool calls — collapses a stack of near-identical chips. */
const TOOL_MANY: Record<string, (n: number) => string> = {
  read_thread: (n) => `Read ${n} threads`,
  draft_reply: (n) => `Drafted ${n} replies`,
  search_mail: (n) => `Searched mail ${n}×`,
  list_pending: () => 'Checked what needs attention'
}

function groupLabel(tool: string, members: ToolStepVM[]): string {
  if (members.length === 1) return cleanToolLabel(members[0].label)
  const many = TOOL_MANY[tool]
  return many ? many(members.length) : `${cleanToolLabel(members[0].label)} ×${members.length}`
}

/**
 * A run of one or more consecutive same-tool calls, rendered as a single chip. Expanding reveals each
 * member's observation + cited mail. A lone call reads like before ("Reading thread"); a stack collapses
 * to a count ("Read 7 threads"), so the timeline stays legible instead of a tower of identical pills.
 */
function ToolGroup({ tool, members }: { tool: string; members: ToolStepVM[] }): JSX.Element {
  const [open, setOpen] = useState(false)
  const running = members.some((m) => m.status === 'running')
  const hasMore = members.some((m) => Boolean(m.summary) || (m.citations?.length ?? 0) > 0)
  return (
    <div
      className={'agent-tool' + (running ? ' running' : '')}
      {...(hasMore ? { 'data-clickable': '' } : {})}
    >
      <button
        type="button"
        className="btn-reset agent-tool-chip"
        onClick={() => hasMore && setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="agent-tool-dot" />
        <span className="agent-tool-label">{groupLabel(tool, members)}</span>
        {running ? <span className="agent-tool-state">working…</span> : null}
        {hasMore ? <span className="agent-tool-caret">{open ? '−' : '+'}</span> : null}
      </button>
      {open && hasMore ? (
        <div className="agent-tool-body">
          {members.map((m) => (
            <Fragment key={m.id}>
              {/* Cited mail collapses to a wrapping row of sender pills (hover → full card popover);
                  fall back to the prose only for text-only tools. */}
              {m.citations?.length ? (
                <div className="agent-cite-chips">
                  {m.citations.map((c) => (
                    <CitationChip key={c.messageId} citation={c} />
                  ))}
                </div>
              ) : m.summary ? (
                <p className="agent-obs">{cleanAgentText(m.summary)}</p>
              ) : null}
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** One rendered row in the grouped timeline: either a collapsed tool group, or a single non-tool step. */
type TimelineItem =
  | { kind: 'toolgroup'; key: string; tool: string; members: ToolStepVM[] }
  | { kind: 'single'; key: string; step: AgentStepVM }

/**
 * Collapse the flat step list for display: drop `present` chips (the present tool renders its own UI
 * blocks — the chip is pure duplication), and fold runs of consecutive same-tool calls into one group.
 */
function groupTimeline(steps: AgentStepVM[]): TimelineItem[] {
  const out: TimelineItem[] = []
  for (let i = 0; i < steps.length; ) {
    const s = steps[i]
    if (s.kind === 'tool' && s.tool === 'present') {
      i++
      continue
    }
    if (s.kind === 'tool') {
      const members: ToolStepVM[] = [s]
      let j = i + 1
      while (j < steps.length) {
        const t = steps[j]
        if (t.kind === 'tool' && t.tool === 'present') {
          j++
          continue
        }
        if (t.kind === 'tool' && t.tool === s.tool) {
          members.push(t)
          j++
          continue
        }
        break
      }
      out.push({ kind: 'toolgroup', key: s.id, tool: s.tool, members })
      i = j
    } else {
      out.push({ kind: 'single', key: s.id, step: s })
      i++
    }
  }
  return out
}

function renderStep(step: AgentStepVM): JSX.Element | null {
  switch (step.kind) {
    case 'user':
      // A follow-up turn's user message, rendered inline (the first turn's goal renders separately).
      return (
        <div className="agent-you agent-you-inline" key={step.id}>
          <div className="agent-you-eyebrow">You</div>
          <p className="agent-you-msg">{step.text}</p>
        </div>
      )
    case 'narration':
      return step.text.trim() ? (
        <p className="agent-narration" key={step.id}>
          {cleanAgentText(step.text)}
        </p>
      ) : null
    case 'tool':
      return <ToolGroup tool={step.tool} members={[step]} key={step.id} />
    case 'proposal':
      return <ProposalStep step={step} key={step.id} />
    case 'draft':
      return <DraftStep step={step} key={step.id} />
    case 'ui':
      return <UiBlockRenderer block={step.block} agentId={step.agentId} key={step.id} />
    case 'delegation':
      return <DelegationStep step={step} key={step.id} />
    case 'ask':
      return <AskStep step={step} key={step.id} />
    default:
      return null
  }
}

function AskStep({ step }: { step: Extract<AgentStepVM, { kind: 'ask' }> }): JSX.Element {
  const answerAgentAsk = useStore((s) => s.answerAgentAsk)
  const awaiting = step.status === 'awaiting'
  return (
    <div className={'agent-ask' + (awaiting ? ' awaiting' : '')}>
      <div className="agent-ask-q">{cleanAgentText(step.question)}</div>
      {awaiting && step.suggestions && step.suggestions.length ? (
        <div className="agent-ask-chips">
          {step.suggestions.map((s, i) => (
            <button
              key={i}
              type="button"
              className="btn-reset agent-btn"
              onClick={() => answerAgentAsk(step.askId, s)}
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
      {!awaiting && step.answer ? <div className="agent-ask-answer">{step.answer}</div> : null}
    </div>
  )
}

function ProposalStep({
  step
}: {
  step: Extract<AgentStepVM, { kind: 'proposal' }>
}): JSX.Element {
  const approveAction = useStore((s) => s.approveAction)
  const awaiting = step.status === 'awaiting'
  return (
    <div className={'agent-action' + (awaiting ? ' awaiting' : '')}>
      <div className="agent-action-label">{step.label}</div>
      {step.detail ? <div className="agent-action-detail">{step.detail}</div> : null}
      {awaiting ? (
        <div className="agent-action-buttons">
          <button
            type="button"
            className="btn-reset agent-btn primary"
            onClick={() => void approveAction(step.actionId, true)}
          >
            Approve
          </button>
          <button
            type="button"
            className="btn-reset agent-btn"
            onClick={() => void approveAction(step.actionId, false)}
          >
            Skip
          </button>
        </div>
      ) : (
        <div className="agent-action-resolved">
          <span className={'agent-pill ' + step.status}>
            {step.status === 'approved' ? 'Approved' : 'Skipped'}
          </span>
          {step.resultSummary ? <span className="agent-result">{step.resultSummary}</span> : null}
        </div>
      )}
    </div>
  )
}

function DraftStep({
  step
}: {
  step: Extract<AgentStepVM, { kind: 'draft' }>
}): JSX.Element {
  const openCompose = useStore((s) => s.openCompose)
  return (
    <div className="agent-draft">
      <div className="agent-draft-eyebrow">Draft reply</div>
      <div className="agent-draft-subject">{step.subject}</div>
      <p className="agent-draft-body">{step.body}</p>
      <button
        type="button"
        className="btn-reset agent-btn"
        onClick={() => openCompose('reply', { threadId: step.threadId, bodyText: step.body })}
      >
        Open in composer
      </button>
    </div>
  )
}

export function Timeline({ steps }: { steps: AgentStepVM[] }): JSX.Element {
  return (
    <div className="agent-timeline">
      {groupTimeline(steps).map((item) =>
        item.kind === 'toolgroup' ? (
          <ToolGroup tool={item.tool} members={item.members} key={item.key} />
        ) : (
          renderStep(item.step)
        )
      )}
    </div>
  )
}

function DelegationStep({
  step
}: {
  step: Extract<AgentStepVM, { kind: 'delegation' }>
}): JSX.Element {
  return (
    <section className={`agent-delegation ${step.status}`}>
      <header className="agent-delegation-head">
        <span className={`agent-delegation-dot ${step.status}`} />
        <span className="agent-delegation-label">{step.label}</span>
        <span className="agent-delegation-state">
          {step.status === 'running' ? 'working…' : 'done'}
        </span>
      </header>
      <div className="agent-delegation-body">
        <Timeline steps={step.steps} />
      </div>
    </section>
  )
}

export function CompanionPane(): JSX.Element {
  const companionFull = useStore((s) => s.companionFull)
  const setCompanionFull = useStore((s) => s.setCompanionFull)
  const setCompanion = useStore((s) => s.setCompanion)
  const setSettings = useStore((s) => s.setSettings)
  const agentRun = useStore((s) => s.agentRun)
  const aiStatus = useStore((s) => s.aiStatus)
  const runAgent = useStore((s) => s.runAgent)
  const answerAgentAsk = useStore((s) => s.answerAgentAsk)
  const resetAgent = useStore((s) => s.resetAgent)
  const cancelAgent = useStore((s) => s.cancelAgent)

  const [draft, setDraft] = useState('')

  const status = agentRun?.status ?? null
  // 'awaiting_input' is an active run paused on a clarifying question: keep the run "working" (Stop
  // button, busy state) but, unlike other working states, the input stays ENABLED so the user can
  // type a free-form answer that resumes the same run.
  const awaitingInput = status === 'awaiting_input'
  const working = status === 'running' || status === 'awaiting' || awaitingInput
  const inputDisabled = !awaitingInput && working
  // Per-role capability: the agent role must be available AND able to call tools (Ollama can't).
  const agentRole = aiStatus?.roles?.agent
  const supportsTools = agentRole ? agentRole.available && agentRole.supportsTools : false
  // No tools available, or the backend told us it's unavailable for this run.
  const noTools = status === 'unavailable' || (!agentRun && !supportsTools)

  const statusLabel =
    status === 'running'
      ? 'working…'
      : status === 'awaiting'
        ? 'needs you'
        : awaitingInput
          ? 'needs your answer'
          : status === 'error'
            ? 'hit a snag'
            : 'ready'

  const submit = (): void => {
    const q = draft.trim()
    if (!q) return
    setDraft('')
    // While paused on a question, the reply resumes the SAME run via agent:answer instead of starting
    // a new one (so the agent keeps the conversation in context).
    if (awaitingInput) {
      const ask = findStep(agentRun?.steps ?? [], (st) => st.kind === 'ask' && st.status === 'awaiting')
      if (ask && ask.kind === 'ask') {
        answerAgentAsk(ask.askId, q)
        return
      }
    }
    void runAgent(q)
  }

  const openSettings = (): void => {
    setSettings(true)
  }

  return (
    <>
      <div className="comp-head">
        <div className="eyebrow">Companion</div>
        <div className="title-row">
          <h2>Your email agent</h2>
          <div className="comp-head-right">
            <span className="status">{statusLabel}</span>
            {working ? (
              <button
                type="button"
                className="btn-reset comp-expand"
                aria-label="Stop the agent"
                title="Stop"
                onClick={() => cancelAgent()}
              >
                Stop
              </button>
            ) : null}
            {agentRun && !working ? (
              <button
                type="button"
                className="btn-reset comp-expand"
                aria-label="New task"
                title="New task"
                onClick={() => resetAgent()}
              >
                New task
              </button>
            ) : null}
            <button
              type="button"
              className="btn-reset comp-expand"
              aria-label={companionFull ? 'Collapse companion' : 'Expand companion'}
              title={companionFull ? 'Collapse' : 'Expand'}
              onClick={() => setCompanionFull(!companionFull)}
            >
              {companionFull ? 'Collapse' : 'Expand'}
            </button>
            <button
              type="button"
              className="btn-reset comp-close"
              aria-label="Hide companion"
              title="Hide companion"
              onClick={() => setCompanion(false)}
            >
              ✕
            </button>
          </div>
        </div>
      </div>

      <div
        className="thread agent-thread"
        role="log"
        aria-live="polite"
        aria-busy={working}
        aria-label="Companion conversation"
      >
        {noTools ? (
          <AiEmptyState
            title="Connect a model to use the Companion agent"
            body={
              <>
                The Companion can search your mail, read threads, draft replies, and triage on your
                behalf — with your approval before anything changes. Connect Claude or GPT in
                Settings to get started.
              </>
            }
            ctaLabel="Open Settings"
            onCta={openSettings}
          />
        ) : !agentRun ? (
          <div className="agent-intro">
            <h3 className="agent-intro-title">What can I take off your plate?</h3>
            <p className="agent-intro-body">
              Hand me a goal and I’ll work through your inbox — searching, reading, and drafting.
              I’ll ask before I archive, snooze, move, or send anything.
            </p>
          </div>
        ) : (
          <>
            {agentRun.goal.trim() ? (
              <div className="agent-you">
                <div className="agent-you-eyebrow">You</div>
                <p className="agent-you-msg">{agentRun.goal}</p>
              </div>
            ) : null}
            <Timeline steps={agentRun.steps} />
            {status === 'running' && agentRun.steps.length === 0 ? (
              <p className="agent-thinking">Thinking…</p>
            ) : null}
            {status === 'error' ? (
              <div className="agent-error">{agentRun.summary ?? 'Something went wrong.'}</div>
            ) : null}
            {status === 'done' && agentRun.summary ? (
              <div className="agent-summary">
                <div className="agent-summary-eyebrow">In short</div>
                <p>{cleanAgentText(agentRun.summary)}</p>
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="composer agent-composer">
        {!noTools ? (
          <div className="suggest agent-quick">
            {QUICK_TASKS.map((text) => (
              <button
                className="chip"
                key={text}
                disabled={working}
                onClick={() => void runAgent(text)}
              >
                {text}
              </button>
            ))}
          </div>
        ) : null}
        <div className="input-wrap">
          <input
            type="text"
            aria-label={awaitingInput ? 'Your answer' : 'Companion task'}
            placeholder={
              awaitingInput
                ? 'Type your answer…'
                : working
                  ? 'Working on it…'
                  : 'Give the Companion a task…'
            }
            autoComplete="off"
            disabled={noTools || inputDisabled}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
          <button
            type="button"
            className="btn-reset send"
            aria-label={awaitingInput ? 'Send answer' : working ? 'Working' : 'Run task'}
            onClick={submit}
            disabled={noTools || inputDisabled}
          >
            {awaitingInput ? 'Answer ↵' : working ? 'Working…' : 'Run ↵'}
          </button>
        </div>
        <div className="typing-hint">
          {working
            ? 'The agent surfaces relevant mail on the left as it works.'
            : 'The Companion always asks before changing or sending anything.'}
        </div>
      </div>
    </>
  )
}
