import { useEffect } from 'react'
import { useStore } from '../store'
import { AiEmptyState } from './AiEmptyState'
import { BriefSkeleton } from './BriefSkeleton'
import type { BriefItem } from '@shared/domain/brief'

/** Three hours, in ms — the default snooze offset for brief actions. */
const SNOOZE_MS = 3 * 3600_000

/** Compact "N days waiting" / "N hours waiting" relative phrase anchored at `from` (epoch ms). */
function waitingPhrase(from: number): string {
  const diff = Date.now() - from
  if (diff < 0) return 'just now'
  const mins = Math.floor(diff / 60000)
  if (mins < 60) return mins <= 1 ? 'just now' : `${mins} min waiting`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} waiting`
  const days = Math.floor(hours / 24)
  return `${days} ${days === 1 ? 'day' : 'days'} waiting`
}

/** Long-form date for the masthead, e.g. "June 5, 2026 · 8:42 AM". */
function mastheadDate(at: number): string {
  const d = new Date(at)
  const date = d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${date} · ${time}`
}

export function BriefPane(): JSX.Element {
  const brief = useStore((s) => s.brief)
  const briefLoading = useStore((s) => s.briefLoading)
  const briefAiAvailable = useStore((s) => s.briefAiAvailable)
  const setBriefMode = useStore((s) => s.setBriefMode)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)
  const draftReply = useStore((s) => s.draftReply)
  const snoozeThread = useStore((s) => s.snoozeThread)
  const setSettings = useStore((s) => s.setSettings)
  const dispatchUiAction = useStore((s) => s.dispatchUiAction)
  const dismissBriefItem = useStore((s) => s.dismissBriefItem)

  useEffect(() => {
    const s = useStore.getState()
    if (!s.brief && !s.briefLoading) void s.loadBrief()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Leave Focus mode and surface the thread in the reading pane.
  const surface = (item: BriefItem): void => {
    setBriefMode(false)
    void openThreadAndSurface(item.threadId)
  }
  // Primary action for items the user owes a reply on: surface + seed a draft reply.
  const replyTo = (item: BriefItem): void => {
    setBriefMode(false)
    void openThreadAndSurface(item.threadId)
    void draftReply(item.threadId)
  }
  const snooze = (item: BriefItem): void => {
    void snoozeThread(item.threadId, Date.now() + SNOOZE_MS)
  }
  // Suppress this item from the brief; it resurfaces only when a newer message arrives on the thread.
  const dismiss = (item: BriefItem): void => void dismissBriefItem(item)

  // (a) first load — full-shape scaffold so the page never lands empty.
  if (briefLoading && !brief) {
    return <BriefSkeleton />
  }

  // (b) no model connected — guide the user, show no content.
  if (!briefAiAvailable) {
    return (
      <div className="brief-pane">
        <AiEmptyState
          title="Connect a model to use Focus mode"
          body={
            <>
              Focus mode reads your inbox and writes a short editorial brief of what needs you — that
              runs on Claude or GPT. Choose a cloud model for Brief in Settings to turn it on.
            </>
          }
          ctaLabel="Open Settings"
          onCta={() => setSettings(true)}
        />
      </div>
    )
  }

  if (!brief) {
    return <BriefSkeleton />
  }

  const { hero, pending, awaiting, fyi, counts } = brief
  const allCaught = !hero && pending.length === 0 && awaiting.length === 0 && fyi.length === 0

  return (
    <div className="brief-pane">
      <div className="brief-col">
        {/* masthead */}
        <div className="brief-masthead">
          <div className="brief-masthead-title">The Brief</div>
          <div className="brief-masthead-meta">
            <div className="brief-eyebrow">{brief.eyebrow}</div>
            <div className="brief-date">{mastheadDate(brief.generatedAt)}</div>
          </div>
        </div>

        {/* editorial lede */}
        {brief.lede ? (
          <div className="brief-lede-card">
            <div className="brief-lede">{brief.lede}</div>
          </div>
        ) : null}

        {/* hero — the single most important thing */}
        {hero ? (
          <div className="brief-hero">
            <div className="brief-kicker">
              <span className="brief-kicker-dot" />
              {hero.deadline ? `Needs you · ${hero.deadline}` : 'Needs you'}
            </div>
            <h1 className="brief-hero-title">{hero.title}</h1>
            {hero.summary ? <p className="brief-hero-context">{hero.summary}</p> : null}
            <div className="brief-hero-byline">
              <span>{hero.fromName}</span>
              {hero.reasonTags.map((t) => (
                <span key={t}>
                  <span className="brief-sep">·</span>
                  {t}
                </span>
              ))}
              <span className="brief-sep">·</span>
              <span>{waitingPhrase(hero.waitingSince)}</span>
            </div>
            <div className="brief-hero-actions">
              {hero.actions?.[0] ? (
                // Grounded contextual CTA (e.g. Check in / Pay / RSVP) takes the primary ink button;
                // reply demotes to a ghost beside Open thread + Snooze.
                <>
                  <button
                    type="button"
                    className="brief-btn brief-btn-primary"
                    onClick={() => dispatchUiAction(hero.actions![0])}
                  >
                    {hero.actions[0].label} →
                  </button>
                  <button type="button" className="brief-btn brief-btn-ghost" onClick={() => replyTo(hero)}>
                    {hero.actionVerb}
                  </button>
                </>
              ) : (
                <button type="button" className="brief-btn brief-btn-primary" onClick={() => replyTo(hero)}>
                  {hero.actionVerb} →
                </button>
              )}
              <button type="button" className="brief-btn brief-btn-ghost" onClick={() => surface(hero)}>
                Open thread
              </button>
              <button type="button" className="brief-btn brief-btn-ghost" onClick={() => snooze(hero)}>
                Snooze 3h
              </button>
              <button
                type="button"
                className="brief-btn brief-btn-ghost"
                aria-label="Dismiss from brief"
                onClick={() => dismiss(hero)}
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        {/* also pending on you */}
        {pending.length > 0 ? (
          <section>
            <div className="brief-section-head">
              <h2>Also pending on you</h2>
              <span className="brief-count-note">
                {counts.pending} {counts.pending === 1 ? 'item' : 'items'}
              </span>
            </div>
            {pending.map((item, i) => (
              <div className="brief-pending-item" key={item.threadId}>
                <div className="brief-pending-rank">{i + 1}</div>
                <div className="brief-pending-body">
                  <div className="brief-pending-title">{item.title}</div>
                  <div className="brief-pending-meta">
                    {item.reasonTags.length > 0 ? (
                      <>
                        <span className="brief-tag">
                          <span className="brief-tag-dot" />
                          {item.reasonTags.join(' · ')}
                        </span>
                        <span className="brief-sep">·</span>
                      </>
                    ) : null}
                    {item.fromName} · {waitingPhrase(item.waitingSince)}
                  </div>
                </div>
                <div className="brief-pending-action">
                  {item.actions?.[0] ? (
                    // Grounded CTA lifted from the anchor message replaces the generic reply verb.
                    <button
                      type="button"
                      className="brief-link-action"
                      onClick={() => dispatchUiAction(item.actions![0])}
                    >
                      {item.actions[0].label} →
                    </button>
                  ) : (
                    <button type="button" className="brief-link-action" onClick={() => replyTo(item)}>
                      {item.actionVerb} →
                    </button>
                  )}
                  <button
                    type="button"
                    className="brief-dismiss"
                    aria-label="Dismiss from brief"
                    title="Dismiss"
                    onClick={() => dismiss(item)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {/* waiting on others */}
        {awaiting.length > 0 ? (
          <section className="brief-subsection">
            <div className="brief-section-head">
              <h2>Waiting on others</h2>
              <span className="brief-count-note">
                {awaiting.length} {awaiting.length === 1 ? 'item' : 'items'}
              </span>
            </div>
            {awaiting.map((item) => (
              // Wrapper avoids an (invalid) nested button: the row title is one button, dismiss is a sibling.
              <div className="brief-quiet-row" key={item.threadId}>
                <button type="button" className="brief-quiet-item" onClick={() => surface(item)}>
                  <span className="brief-qt">{item.title}</span>
                  <span className="brief-qm">{waitingPhrase(item.waitingSince)}</span>
                </button>
                <button
                  type="button"
                  className="brief-dismiss"
                  aria-label="Dismiss from brief"
                  title="Dismiss"
                  onClick={() => dismiss(item)}
                >
                  Dismiss
                </button>
              </div>
            ))}
          </section>
        ) : null}

        {/* for your information */}
        {fyi.length > 0 ? (
          <section className="brief-subsection">
            <div className="brief-section-head">
              <h2>For your information</h2>
              <span className="brief-count-note">low priority</span>
            </div>
            {fyi.map((item) => (
              // Wrapper avoids an (invalid) nested button: the row title is one button, dismiss is a sibling.
              <div className="brief-quiet-row" key={item.threadId}>
                <button type="button" className="brief-quiet-item" onClick={() => surface(item)}>
                  <span className="brief-qt">{item.title}</span>
                  <span className="brief-qm">{item.fromName}</span>
                </button>
                <button
                  type="button"
                  className="brief-dismiss"
                  aria-label="Dismiss from brief"
                  title="Dismiss"
                  onClick={() => dismiss(item)}
                >
                  Dismiss
                </button>
              </div>
            ))}
          </section>
        ) : null}

        <div className="brief-foot">
          {allCaught
            ? "You're all caught up. — Lumen"
            : "You're all caught up below this line. — Lumen"}
        </div>
      </div>
    </div>
  )
}
