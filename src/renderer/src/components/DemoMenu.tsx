import { useState } from 'react'
import { useStore } from '../store'

/**
 * Title-bar Demo control. Visible only when at least one connected account is a demo persona. Lets the
 * presenter inject a fresh AI-written inbound email at runtime ("Generate new email") — optionally
 * steered by a short prompt — which arrives live through the normal sync path and lights up the AI
 * features. Near-monochrome per DESIGN.md: no decorative color, blue reserved for the focus ring.
 */
export function DemoMenu(): JSX.Element | null {
  const accounts = useStore((s) => s.accounts)
  const injectingDemo = useStore((s) => s.injectingDemo)
  const injectDemoEmail = useStore((s) => s.injectDemoEmail)

  const demoAccounts = accounts.filter((a) => a.demoPersona != null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(0)
  const [prompt, setPrompt] = useState('')

  if (demoAccounts.length === 0) return null

  const idx = Math.min(selected, demoAccounts.length - 1)
  const target = demoAccounts[idx]

  const generate = (): void => {
    void injectDemoEmail(target.id, prompt.trim() || undefined)
    setPrompt('')
  }

  return (
    <span className="demo-menu-wrap">
      <button
        type="button"
        className="btn-reset demo-spark"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Generate a demo email"
        title="Generate a demo email"
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M8 1.5c.32 2.55 1.45 3.68 4 4-2.55.32-3.68 1.45-4 4-.32-2.55-1.45-3.68-4-4 2.55-.32 3.68-1.45 4-4Z"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <path
            d="M12.6 9.4c.13.95.62 1.45 1.6 1.6-.98.15-1.47.65-1.6 1.6-.13-.95-.62-1.45-1.6-1.6.98-.15 1.47-.65 1.6-1.6Z"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open ? (
        <>
          <div className="demo-pop-backdrop" onClick={() => setOpen(false)} />
          <div className="demo-pop" role="dialog" aria-label="Demo controls">
            <div className="demo-pop-title">Generate a new email</div>
            <div className="demo-pop-sub">
              Writes a fresh inbound for this demo inbox and delivers it live.
            </div>

            {demoAccounts.length > 1 ? (
              <select
                className="demo-pop-select"
                value={idx}
                onChange={(e) => setSelected(Number(e.target.value))}
              >
                {demoAccounts.map((a, i) => (
                  <option key={a.id} value={i}>
                    {a.displayName}
                  </option>
                ))}
              </select>
            ) : (
              <div className="demo-pop-account">{target.displayName}</div>
            )}

            <input
              className="demo-pop-input"
              type="text"
              placeholder="From / about… (optional)"
              value={prompt}
              disabled={injectingDemo}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !injectingDemo) generate()
              }}
            />

            <button
              type="button"
              className="btn-reset demo-pop-go"
              disabled={injectingDemo}
              onClick={generate}
            >
              {injectingDemo ? 'Generating…' : 'Generate email'}
            </button>
          </div>
        </>
      ) : null}
    </span>
  )
}
