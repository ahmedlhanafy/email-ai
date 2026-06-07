import { useState } from 'react'
import './companion-tab.css'
import { useStore } from '../store'
import { AiEmptyState } from './AiEmptyState'
import { Timeline, cleanAgentText } from './CompanionPane'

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
  const resetAgent = useStore((s) => s.resetAgent)
  const cancelAgent = useStore((s) => s.cancelAgent)
  const newSession = useStore((s) => s.newSession)
  const setSettings = useStore((s) => s.setSettings)

  const [draft, setDraft] = useState('')

  const status = agentRun?.status ?? null
  const working = status === 'running' || status === 'awaiting'

  // Per-feature capability (same logic as CompanionPane): the agent feature must be available AND able
  // to call tools, falling back to the legacy global flag for older main processes.
  const agentFeature = aiStatus?.features?.agent
  const supportsTools = agentFeature
    ? agentFeature.available && agentFeature.supportsTools
    : (aiStatus?.supportsTools ?? false)
  const noTools = status === 'unavailable' || (!agentRun && !supportsTools)

  const statusLabel =
    status === 'running'
      ? 'working…'
      : status === 'awaiting'
        ? 'needs you'
        : status === 'error'
          ? 'hit a snag'
          : 'ready'

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null
  const sessionTitle = activeSession?.title ?? 'New session'

  const submit = (): void => {
    const q = draft.trim()
    if (!q) return
    setDraft('')
    void runAgent(q)
  }

  const openSettings = (): void => {
    setSettings(true)
  }

  // "New task" here both resets the live workspace and clears the active session (blank workspace).
  const startNew = (): void => {
    resetAgent()
    newSession()
  }

  return (
    <div className="companion-tab">
      <div className="cst-workspace">
        <header className="cst-head">
          <div className="cst-head-title">
            <div className="eyebrow">Companion</div>
            <h2>{sessionTitle}</h2>
          </div>
          <div className="cst-head-right">
            <span className={'cst-status ' + (status ?? 'idle')}>{statusLabel}</span>
            {working ? (
              <button
                type="button"
                className="btn-reset cst-headbtn"
                title="Stop"
                onClick={() => cancelAgent()}
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                className="btn-reset cst-headbtn"
                title="New task"
                onClick={startNew}
              >
                New task
              </button>
            )}
          </div>
        </header>

        <div className="thread agent-thread cst-thread">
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

        <div className="composer agent-composer cst-composer">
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
              ? 'The agent surfaces relevant mail inline as it works.'
              : 'The Companion always asks before changing or sending anything.'}
          </div>
        </div>
      </div>
    </div>
  )
}
