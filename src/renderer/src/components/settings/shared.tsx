/**
 * Shared style tokens + helpers used by more than one Settings section. Kept tiny and behavior-free
 * so each section file can import exactly what it needs.
 */

export const addBtnStyle: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 12.5,
  fontWeight: 600,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 8,
  padding: '6px 12px',
  cursor: 'pointer'
}

export const aiInputStyle: React.CSSProperties = {
  fontFamily: 'var(--sans)',
  fontSize: 13,
  color: 'var(--ink)',
  background: 'var(--paper)',
  border: '1px solid var(--line)',
  borderRadius: 8,
  padding: '6px 10px',
  outline: 'none',
  width: '100%'
}

export function SectionLoading({ title }: { title: string }): JSX.Element {
  return (
    <section className="set-section">
      <div className="set-h">{title}</div>
      <div style={{ color: 'var(--gray-2)', fontSize: 12.5 }}>Loading…</div>
    </section>
  )
}
