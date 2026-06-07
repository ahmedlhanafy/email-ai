import { useEffect, useState } from 'react'

/**
 * BriefSkeleton — full-shape loading scaffold for the Focus / "Brief" pane.
 *
 * The user must never land on an empty page with a single line of loading text.
 * This renders the SAME `.brief-pane > .brief-col` scaffold and vertical rhythm
 * as the real brief, swapping every dynamic text run for a token-driven shimmer
 * bar: masthead (real serif "The Brief" title kept, eyebrow + date ghosted), an
 * editorial lede card, the hero (kicker chip, big title, context, byline, three
 * ghost actions), an "Also pending on you" ranked stack, and a quiet "Waiting on
 * others" subsection. Because the silhouette matches the real page 1:1, content
 * swaps in with near-zero layout shift — "the ink not yet dry".
 *
 * Accessibility: the root is a polite live region marked aria-busy, with one
 * visually-hidden line so screen readers hear progress instead of a wall of
 * empty decorative bars (which are all aria-hidden). All motion is decorative
 * and is fully neutralised under prefers-reduced-motion (handled in styles.css).
 */

const PHASES = ['Reading your inbox…', 'Ranking what needs you…', 'Writing your brief…'] as const

export function BriefSkeleton({ phaseLabel }: { phaseLabel?: string }): JSX.Element {
  // Rotate a calm editorial caption so the wait feels intentional. If the caller
  // pins a phaseLabel we honour it and skip the timer entirely.
  const [phaseIdx, setPhaseIdx] = useState(0)

  useEffect(() => {
    if (phaseLabel) return
    const id = window.setInterval(() => {
      setPhaseIdx((i) => (i + 1) % PHASES.length)
    }, 2200)
    return () => window.clearInterval(id)
  }, [phaseLabel])

  const caption = phaseLabel ?? PHASES[phaseIdx]

  // Four pending rows + three quiet rows mirror the typical brief density.
  const pendingRows = [0, 1, 2, 3]
  const quietRows = [0, 1, 2]

  return (
    <div className="brief-pane brief-sk" role="status" aria-live="polite" aria-busy="true">
      {/* sr-only narration so screen readers aren't left silent */}
      <span className="brief-sk-sronly">{caption}</span>

      <div className="brief-col" aria-hidden="true">
        {/* masthead — real static title, ghosted eyebrow + date */}
        <div className="brief-masthead brief-sk-masthead">
          <div className="brief-masthead-title">The Brief</div>
          <div className="brief-masthead-meta">
            <span className="brief-sk-bar brief-sk-bar--eyebrow" />
            <span className="brief-sk-bar brief-sk-bar--date" />
          </div>
        </div>

        {/* rotating editorial status caption tucked beneath the masthead rule */}
        <div className="brief-sk-caption">{caption}</div>

        {/* editorial lede card — 3 measured lines of serif prose */}
        <div className="brief-lede-card brief-sk-lede-card">
          <span className="brief-sk-bar brief-sk-bar--lede" />
          <span className="brief-sk-bar brief-sk-bar--lede" />
          <span className="brief-sk-bar brief-sk-bar--lede brief-sk-bar--lede-end" />
        </div>

        {/* hero — the single most important thing */}
        <div className="brief-hero brief-sk-hero">
          <div className="brief-sk-kicker">
            <span className="brief-sk-kicker-dot" />
            <span className="brief-sk-bar brief-sk-bar--kicker" />
          </div>
          <span className="brief-sk-bar brief-sk-bar--title" />
          <span className="brief-sk-bar brief-sk-bar--title brief-sk-bar--title-end" />
          <span className="brief-sk-bar brief-sk-bar--context" />
          <span className="brief-sk-bar brief-sk-bar--context brief-sk-bar--context-end" />
          <span className="brief-sk-bar brief-sk-bar--byline" />
          <div className="brief-sk-actions">
            <span className="brief-sk-btn brief-sk-btn--primary" />
            <span className="brief-sk-btn" />
            <span className="brief-sk-btn brief-sk-btn--narrow" />
          </div>
        </div>

        {/* "Also pending on you" — ranked stack */}
        <section>
          <div className="brief-section-head brief-sk-section-head">
            <span className="brief-sk-bar brief-sk-bar--head" />
            <span className="brief-sk-bar brief-sk-bar--count" />
          </div>
          {pendingRows.map((i) => (
            <div className="brief-pending-item brief-sk-pending-item" key={i}>
              <span className="brief-sk-rank" />
              <div className="brief-pending-body">
                <span
                  className={`brief-sk-bar brief-sk-bar--pending-title${
                    i % 2 === 0 ? '' : ' brief-sk-bar--pending-title-short'
                  }`}
                />
                <span className="brief-sk-bar brief-sk-bar--pending-meta" />
              </div>
              <span className="brief-pending-action">
                <span className="brief-sk-pill" />
              </span>
            </div>
          ))}
        </section>

        {/* "Waiting on others" — quiet subsection */}
        <section className="brief-subsection brief-sk-subsection">
          <div className="brief-section-head brief-sk-section-head">
            <span className="brief-sk-bar brief-sk-bar--head brief-sk-bar--head-quiet" />
          </div>
          {quietRows.map((i) => (
            <div className="brief-quiet-item brief-sk-quiet-item" key={i}>
              <span className="brief-sk-bar brief-sk-bar--quiet-title" />
              <span className="brief-sk-bar brief-sk-bar--quiet-meta" />
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}
