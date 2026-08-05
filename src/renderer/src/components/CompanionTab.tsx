import { useEffect, useState } from 'react'
import './companion-tab.css'
import './companion-redesign.css'
import { useStore } from '../store'
import { CompanionUserBubble, Timeline, cleanAgentText } from './CompanionPane'
import { findStep } from '../agentVm'
import type { Brief, BriefItem } from '@shared/domain/brief'
import type { UiAction } from '@shared/domain/ui-dsl'

const VISIBLE_FOLDED_ITEMS = 4

export function landingQueues(brief: Brief | null): {
  primary: BriefItem | null
  upNext: BriefItem[]
} {
  if (!brief) return { primary: null, upNext: [] }
  const primary = brief.hero ?? brief.pending[0] ?? null
  return {
    primary,
    upNext: brief.pending.filter((item) => item.threadId !== primary?.threadId).slice(0, 3)
  }
}

export function relativeAge(from: number, now = Date.now()): string {
  const diff = Math.max(0, now - from)
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

export function directActionFor(item: BriefItem): UiAction {
  const grounded = item.actions?.[0]
  if (grounded) {
    return {
      ...grounded,
      threadId: grounded.threadId ?? item.threadId,
      messageId: grounded.messageId ?? item.messageId
    }
  }
  const shouldDraft = /reply|respond|draft|follow up/i.test(item.actionVerb)
  return {
    kind: shouldDraft ? 'reply' : 'open',
    label: item.actionVerb.trim() || (shouldDraft ? 'Draft reply' : 'Review'),
    threadId: item.threadId,
    messageId: item.messageId
  }
}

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
  const brief = useStore((s) => s.brief)
  const briefLoading = useStore((s) => s.briefLoading)
  const loadBrief = useStore((s) => s.loadBrief)
  const runAgent = useStore((s) => s.runAgent)
  const answerAgentAsk = useStore((s) => s.answerAgentAsk)
  const cancelAgent = useStore((s) => s.cancelAgent)
  const setSettings = useStore((s) => s.setSettings)
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)

  const [draft, setDraft] = useState('')
  const [openSection, setOpenSection] = useState<'awaiting' | 'fyi' | null>(null)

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

  useEffect(() => {
    if (!agentRun && !brief && !briefLoading) void loadBrief({ localOnly: true })
  }, [agentRun, brief, briefLoading, loadBrief])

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

  const showLanding = !agentRun
  const pulse = brief?.pulse
  const { primary: primaryItem, upNext } = landingQueues(brief)
  const awaiting = brief?.awaiting ?? []
  const fyi = brief?.fyi ?? []
  const awaitingCount = pulse?.awaitingReply ?? awaiting.length
  const fyiCount = pulse?.fyiThreads ?? fyi.length
  const landingHeadline =
    pulse && pulse.needsAttention > 0
      ? `${pulse.needsAttention} ${pulse.needsAttention === 1 ? 'thing may' : 'things may'} need you today`
      : pulse && pulse.awaitingReply > 0
        ? 'You’re waiting on a few replies'
        : 'Your inbox looks calm'

  const startTask = (goal: string, threadId?: Parameters<typeof runAgent>[1]): void => {
    if (noTools) return
    void runAgent(goal, threadId)
  }

  const askCompanionAbout = (item: BriefItem): void => {
    startTask(
      `Help me handle the message from ${item.fromName} about “${item.title}”. Start by explaining what needs me, then suggest the safest next step.`,
      item.threadId
    )
  }

  const runDirectAction = (item: BriefItem): void => dispatchUiAction(directActionFor(item))

  const toggleSection = (section: 'awaiting' | 'fyi'): void => {
    setOpenSection((current) => (current === section ? null : section))
  }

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
          className={'thread agent-thread cst-thread cr-thread' + (showLanding ? ' cr-thread-landing' : '')}
          role="log"
          aria-live="polite"
          aria-busy={working}
          aria-label="Companion conversation"
        >
          {showLanding ? (
            <div className="cr-landing">
              <div className="cr-landing-head">
                <div>
                  <div className="cr-landing-eyebrow">Your inbox right now</div>
                  <h3 className="cr-landing-title">{landingHeadline}</h3>
                </div>
                <button
                  type="button"
                  className="btn-reset cr-landing-refresh"
                  disabled={briefLoading}
                  onClick={() => void loadBrief()}
                >
                  {briefLoading ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>

              {briefLoading && !brief ? (
                <div className="cr-landing-loading" role="status">
                  Reading your inbox…
                </div>
              ) : (
                <>
                  {primaryItem ? (
                    <section className="cr-action-hero" aria-label="Most urgent inbox item">
                      <span className="cr-urgent-dot" aria-hidden="true" />
                      <div className="cr-action-hero-copy">
                        <h4>
                          <span>{primaryItem.fromName}</span>
                          <span className="cr-title-sep" aria-hidden="true"> — </span>
                          <span>{primaryItem.title}</span>
                        </h4>
                        {primaryItem.deadline ? (
                          <div className="cr-action-deadline">{primaryItem.deadline}</div>
                        ) : null}
                        {primaryItem.summary ? <p>{primaryItem.summary}</p> : null}
                        <div className="cr-action-meta">
                          {primaryItem.reasonTags.slice(0, 2).join(' · ') || relativeAge(primaryItem.waitingSince)}
                        </div>
                      </div>
                      <div className="cr-action-hero-actions">
                        <button
                          type="button"
                          className="btn-reset cr-action-primary"
                          onClick={() => runDirectAction(primaryItem)}
                        >
                          {directActionFor(primaryItem).label}
                        </button>
                        <button
                          type="button"
                          className="btn-reset cr-action-secondary"
                          disabled={noTools}
                          onClick={() => askCompanionAbout(primaryItem)}
                        >
                          Ask Companion
                        </button>
                      </div>
                    </section>
                  ) : brief?.lede ? (
                    <p className="cr-landing-lede">{brief.lede}</p>
                  ) : null}

                  {upNext.length > 0 ? (
                    <section className="cr-action-section">
                      <div className="cr-section-label">Up next</div>
                      <div className="cr-action-list">
                        {upNext.map((item) => {
                          const action = directActionFor(item)
                          return (
                            <div className="cr-action-row" key={item.threadId}>
                              <div className="cr-action-row-copy">
                                <div className="cr-action-row-title">
                                  {item.fromName} — {item.title}
                                </div>
                                <div className="cr-action-row-detail">
                                  {item.summary || item.reasonTags.join(' · ') || relativeAge(item.waitingSince)}
                                </div>
                              </div>
                              <div className="cr-action-row-actions">
                                <button
                                  type="button"
                                  className="btn-reset cr-row-primary"
                                  onClick={() => dispatchUiAction(action)}
                                >
                                  {action.label}
                                </button>
                                <button
                                  type="button"
                                  className="btn-reset cr-row-secondary"
                                  disabled={noTools}
                                  onClick={() => askCompanionAbout(item)}
                                >
                                  Ask Companion
                                </button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  ) : null}

                  <section className={'cr-fold' + (openSection === 'awaiting' ? ' open' : '')}>
                    <div className="cr-fold-head">
                      <button
                        type="button"
                        className="btn-reset cr-fold-toggle"
                        aria-expanded={openSection === 'awaiting'}
                        onClick={() => toggleSection('awaiting')}
                      >
                        <span>Waiting on others</span>
                        <span className="cr-fold-count">{awaitingCount}</span>
                        <span className="cr-fold-chevron" aria-hidden="true">⌄</span>
                      </button>
                      {awaiting.length > 0 ? (
                        <button
                          type="button"
                          className="btn-reset cr-fold-companion"
                          disabled={noTools}
                          onClick={() =>
                            startTask(
                              `Review the ${awaitingCount} threads in my Brief where I am waiting on someone else. Tell me which follow-ups are worth drafting now.`
                            )
                          }
                        >
                          Review {awaitingCount} with Companion
                        </button>
                      ) : null}
                    </div>
                    {openSection === 'awaiting' ? (
                      <div className="cr-fold-body">
                        {awaiting.length > 0 ? (
                          awaiting.slice(0, VISIBLE_FOLDED_ITEMS).map((item) => (
                            <div className="cr-fold-row" key={item.threadId}>
                              <div className="cr-fold-copy">
                                <span className="cr-fold-title">{item.fromName} — {item.title}</span>
                                <span className="cr-fold-meta">
                                  Waiting {relativeAge(item.waitingSince).replace(' ago', '')}
                                </span>
                              </div>
                              <div className="cr-fold-actions">
                                <button
                                  type="button"
                                  className="btn-reset cr-fold-link"
                                  onClick={() => dispatchUiAction({ kind: 'open', label: 'Open', threadId: item.threadId })}
                                >
                                  Open
                                </button>
                                <button
                                  type="button"
                                  className="btn-reset cr-fold-link"
                                  onClick={() =>
                                    dispatchUiAction({ kind: 'reply', label: 'Draft follow-up', threadId: item.threadId })
                                  }
                                >
                                  Draft follow-up
                                </button>
                              </div>
                            </div>
                          ))
                        ) : (
                          <div className="cr-fold-empty">Nothing is waiting on someone else right now.</div>
                        )}
                      </div>
                    ) : null}
                  </section>

                  <section className={'cr-fold' + (openSection === 'fyi' ? ' open' : '')}>
                    <div className="cr-fold-head">
                      <button
                        type="button"
                        className="btn-reset cr-fold-toggle"
                        aria-expanded={openSection === 'fyi'}
                        onClick={() => toggleSection('fyi')}
                      >
                        <span>FYI</span>
                        <span className="cr-fold-count">{fyiCount}</span>
                        <span className="cr-fold-chevron" aria-hidden="true">⌄</span>
                      </button>
                      {fyi.length > 0 ? (
                        <button
                          type="button"
                          className="btn-reset cr-fold-companion"
                          disabled={noTools}
                          onClick={() =>
                            startTask(
                              `Review the ${fyiCount} FYI messages in my Brief. Group them, summarize anything worth knowing, and propose a cleanup checklist. Do not change anything without my approval.`
                            )
                          }
                        >
                          Review {fyiCount} with Companion
                        </button>
                      ) : null}
                    </div>
                    {openSection === 'fyi' ? (
                      <div className="cr-fold-body">
                        {fyi.length > 0 ? (
                          fyi.slice(0, VISIBLE_FOLDED_ITEMS).map((item) => (
                            <div className="cr-fold-row" key={item.threadId}>
                              <div className="cr-fold-copy">
                                <span className="cr-fold-title">{item.fromName} — {item.title}</span>
                                <span className="cr-fold-meta">
                                  {item.reasonTags.includes('Account notice')
                                    ? 'Account notice'
                                    : (item.reasonTags.at(-1) ?? 'FYI')}{' '}
                                  · {relativeAge(item.waitingSince)}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="btn-reset cr-fold-link"
                                onClick={() => dispatchUiAction({ kind: 'open', label: 'Open', threadId: item.threadId })}
                              >
                                Open
                              </button>
                            </div>
                          ))
                        ) : (
                          <div className="cr-fold-empty">No FYI items are in this Brief.</div>
                        )}
                      </div>
                    ) : null}
                  </section>
                </>
              )}

              <div className="cr-landing-composer">{inputRow}</div>
              <div className="cr-landing-hint">
                {noTools ? (
                  <>
                    The brief is available locally.{' '}
                    <button type="button" className="btn-reset cr-settings-link" onClick={openSettings}>
                      Connect a cloud model
                    </button>{' '}
                    to work through it with Companion.
                  </>
                ) : (
                  'Changes and sends always wait for your approval.'
                )}
              </div>
            </div>
          ) : noTools ? (
            <div className="agent-error">Connect a cloud model in Settings to continue this session.</div>
          ) : agentRun ? (
            <>
              {agentRun.goal.trim() ? (
                <CompanionUserBubble text={agentRun.goal} />
              ) : null}
              <div className="cr-turn cr-turn-agent">
                <div className="cr-mark" aria-hidden="true" />
                <div className="cr-agent-body">
                  <Timeline steps={agentRun.steps} userTurnsAsBubbles />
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

        {!showLanding && !noTools ? (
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
