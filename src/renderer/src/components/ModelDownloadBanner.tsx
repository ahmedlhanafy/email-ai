import { useStore } from '../store'

/**
 * Non-blocking first-run banner shown while the on-device AI model downloads (hundreds of MB on first
 * launch). The app stays fully usable meanwhile — search/labeling fall back to the deterministic hash
 * embedder — so this is purely informational and dismissible. It disappears on its own once the model
 * is ready or the fallback engages (driven by 'ai:modelProgress' → store.onModelProgress).
 */
export function ModelDownloadBanner(): JSX.Element | null {
  const md = useStore((s) => s.modelDownload)
  const dismiss = useStore((s) => s.dismissModelDownload)

  if (!md.visible) return null

  const pct = md.pct
  const label =
    pct !== null ? `Downloading on-device AI model… ${pct}%` : 'Downloading on-device AI model…'

  return (
    <div
      className="model-dl-banner"
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        bottom: 16,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        maxWidth: 460,
        padding: '10px 14px',
        background: 'var(--paper, #fff)',
        border: '1px solid var(--line, #e3e3e3)',
        borderRadius: 10,
        boxShadow: '0 6px 24px rgba(0,0,0,0.12)',
        fontFamily: 'var(--sans)',
        fontSize: 12.5,
        color: 'var(--ink, #1a1a1a)'
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 240 }}>
        <span style={{ fontWeight: 600 }}>{label}</span>
        <div
          aria-hidden
          style={{
            height: 4,
            borderRadius: 4,
            background: 'var(--line, #e3e3e3)',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              height: '100%',
              width: pct !== null ? `${pct}%` : '40%',
              background: 'var(--accent, #3b6ef5)',
              borderRadius: 4,
              transition: 'width 0.3s ease',
              // Indeterminate hint when we don't have a percent yet.
              opacity: pct !== null ? 1 : 0.6
            }}
          />
        </div>
        <span style={{ color: 'var(--ink-2, #6b6b6b)', fontSize: 11.5 }}>
          Search and labeling keep working while this finishes.
        </span>
      </div>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        style={{
          marginLeft: 'auto',
          border: 'none',
          background: 'transparent',
          cursor: 'pointer',
          fontSize: 16,
          lineHeight: 1,
          color: 'var(--ink-2, #6b6b6b)'
        }}
      >
        ×
      </button>
    </div>
  )
}
