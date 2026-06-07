import { useState } from 'react'
import { useStore } from '../store'
import { AiEmptyState } from './AiEmptyState'
import { relTime } from './util'
import type { AgentCitation } from '@shared/domain/agent'
import type { ThreadId } from '@shared/domain/ids'
import type { AgentStepVM } from '../agentVm'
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

function ToolStep({
  step
}: {
  step: Extract<AgentStepVM, { kind: 'tool' }>
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const hasMore = Boolean(step.summary) || (step.citations?.length ?? 0) > 0
  return (
    <div
      className={'agent-tool' + (step.status === 'running' ? ' running' : '')}
      {...(hasMore ? { 'data-clickable': '' } : {})}
    >
      <button
        type="button"
        className="btn-reset agent-tool-chip"
        onClick={() => hasMore && setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="agent-tool-dot" />
        <span className="agent-tool-label">{step.label}</span>
        {step.status === 'running' ? <span className="agent-tool-state">working…</span> : null}
        {hasMore ? <span className="agent-tool-caret">{open ? '−' : '+'}</span> : null}
      </button>
      {open && hasMore ? (
        <div className="agent-tool-body">
          {step.summary ? <p className="agent-obs">{cleanAgentText(step.summary)}</p> : null}
          {step.citations?.map((c) => (
            <EmailCard key={c.messageId} citation={c} />
          ))}
        </div>
      ) : null}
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
      {steps.map((step) => {
        switch (step.kind) {
          case 'narration':
            return step.text.trim() ? (
              <p className="agent-narration" key={step.id}>
                {cleanAgentText(step.text)}
              </p>
            ) : null
          case 'tool':
            return <ToolStep step={step} key={step.id} />
          case 'proposal':
            return <ProposalStep step={step} key={step.id} />
          case 'draft':
            return <DraftStep step={step} key={step.id} />
          case 'ui':
            return <UiBlockRenderer block={step.block} agentId={step.agentId} key={step.id} />
          case 'delegation':
            return <DelegationStep step={step} key={step.id} />
          default:
            return null
        }
      })}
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
  const resetAgent = useStore((s) => s.resetAgent)
  const cancelAgent = useStore((s) => s.cancelAgent)

  const [draft, setDraft] = useState('')

  const status = agentRun?.status ?? null
  const working = status === 'running' || status === 'awaiting'
  // Per-feature capability: the agent feature must be available AND able to call tools. Fall back to
  // the legacy global supportsTools flag when the per-feature map is absent (older main process).
  const agentFeature = aiStatus?.features?.agent
  const supportsTools = agentFeature
    ? agentFeature.available && agentFeature.supportsTools
    : (aiStatus?.supportsTools ?? false)
  // No tools available, or the backend told us it's unavailable for this run.
  const noTools = status === 'unavailable' || (!agentRun && !supportsTools)

  const statusLabel =
    status === 'running'
      ? 'working…'
      : status === 'awaiting'
        ? 'needs you'
        : status === 'error'
          ? 'hit a snag'
          : 'ready'

  const submit = (): void => {
    const q = draft.trim()
    if (!q) return
    setDraft('')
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

      <div className="thread agent-thread">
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
            placeholder={working ? 'Working on it…' : 'Give the Companion a task…'}
            autoComplete="off"
            disabled={noTools || working}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
          />
          <button
            type="button"
            className="btn-reset send"
            onClick={submit}
            disabled={noTools || working}
          >
            {working ? 'Working…' : 'Run ↵'}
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
