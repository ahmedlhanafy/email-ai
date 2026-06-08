import { useState } from 'react'
import './companion-tab.css'
import './companion-redesign.css'
import { useStore } from '../store'
import { AiEmptyState } from './AiEmptyState'
import { Timeline, cleanAgentText } from './CompanionPane'
import { findStep } from '../agentVm'

/** Quick-start tasks the user can hand the agent in one tap (mirrors CompanionPane). */
const QUICK_TASKS = [
  'Catch me up on what I missed',
  'What needs me today?',
  'Triage my newsletters',
  'Draft replies to everyone waiting on me'
]

/**
 * The Companion tab's workspace (tab === 'companion'). The session list lives in the unified left
 * Sidebar now; this is just the agent workspace. It reuses CompanionPane's run UI (Timeline / step
 * renderers, the empty/intro states, and the composer) but drops the old floating-panel chrome — no
 * expand/collapse/hide/✕. Selecting a past session rebuilds store.agentRun from its transcript, so
 * history renders here exactly like a live run.
 */
export function CompanionTab(): JSX.Element {
  const sessions = useStore((s) => s.sessions)
  const activeSessionId = useStore((s) => s.activeSessionId)
  const agentRun = useStore((s) => s.agentRun)
  const aiStatus = useStore((s) => s.aiStatus)
  const runAgent = useStore((s) => s.runAgent)
  const answerAgentAsk = useStore((s) => s.answerAgentAsk)
  const cancelAgent = useStore((s) => s.cancelAgent)
  const setSettings = useStore((s) => s.setSettings)

  const [draft, setDraft] = useState('')

  const status = agentRun?.status ?? null
  // 'awaiting_input' keeps the run active but re-enables the input so the reply resumes the same run.
  const awaitingInput = status === 'awaiting_input'
  const working = status === 'running' || status === 'awaiting' || awaitingInput
  const inputDisabled = !awaitingInput && working

  // Per-role capability (same logic as CompanionPane): the agent role must be available AND able to
  // call tools (Ollama can't, so an Ollama-routed agent role reports unavailable here).
  const agentRole = aiStatus?.roles?.agent
  const supportsTools = agentRole ? agentRole.available && agentRole.supportsTools : false
  const noTools = status === 'unavailable' || (!agentRun && !supportsTools)

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null
  const sessionTitle = activeSession?.title ?? 'New session'

  const submit = (): void => {
    const q = draft.trim()
    if (!q) return
    setDraft('')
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

  // The composer is one element used in two places: centered in the empty-state hero, or pinned at the
  // bottom once a run is underway.
  const inputRow = (
    <div className="cr-input-row">
      <input
        type="text"
        className="cr-input"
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
        className="btn-reset cr-send"
        aria-label={awaitingInput ? 'Send answer' : working ? 'Working' : 'Run task'}
        onClick={submit}
        disabled={noTools || inputDisabled}
      >
        {awaitingInput ? 'Answer' : working ? 'Working' : 'Run'}
        <span className="cr-send-arrow" aria-hidden="true">
          →
        </span>
      </button>
    </div>
  )

  const showHero = !noTools && !agentRun

  return (
    <div className="companion-tab companion-redesign">
      <div className="cst-workspace">
        <header className="cst-head cr-head">
          <div className="cst-head-title">
            <div className="eyebrow">Companion</div>
            <h2>{sessionTitle}</h2>
          </div>
          <div className="cst-head-right">
            {working ? (
              <button
                type="button"
                className="btn-reset cr-headbtn"
                aria-label="Stop agent run"
                onClick={() => cancelAgent()}
              >
                Stop
              </button>
            ) : null}
          </div>
          {status === 'running' ? <div className="cr-ribbon" /> : null}
        </header>

        <div
          className={'thread agent-thread cst-thread cr-thread' + (showHero ? ' cr-thread-hero' : '')}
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
          ) : showHero ? (
            <div className="cr-hero">
              <div className="cr-mark" aria-hidden="true" />
              <h3 className="cr-intro-title">What can I take off your plate?</h3>
              <p className="cr-intro-body">
                Hand me a goal and I’ll work through your inbox — searching, reading, and drafting.
                I’ll ask before I archive, snooze, move, or send anything.
              </p>
              {inputRow}
              <div className="cr-suggest">
                {QUICK_TASKS.map((text) => (
                  <button
                    type="button"
                    className="chip"
                    key={text}
                    disabled={working}
                    onClick={() => void runAgent(text)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          ) : agentRun ? (
            <>
              {agentRun.goal.trim() ? (
                <div className="cr-turn cr-turn-user">
                  <div className="cr-bubble">{agentRun.goal}</div>
                </div>
              ) : null}
              <div className="cr-turn cr-turn-agent">
                <div className="cr-mark" aria-hidden="true" />
                <div className="cr-agent-body">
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
                </div>
              </div>
            </>
          ) : null}
        </div>

        {!showHero && !noTools ? (
          <div className="composer agent-composer cst-composer cr-composer">
            {inputRow}
            <div className="cr-hint">
              {working
                ? 'The agent surfaces relevant mail inline as it works.'
                : 'The Companion always asks before changing or sending anything.'}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
