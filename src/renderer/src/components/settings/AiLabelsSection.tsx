import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import type { AiLabelDef } from '@shared/domain/model'
import { OTHER_AI_LABEL_NAME } from '@shared/domain/model'
import { addBtnStyle, aiInputStyle } from './shared'

/** A neutral default for a freshly-added AI label (sensible name/description/color). */
const NEW_AI_LABEL = {
  name: 'New label',
  description: 'Describe the kind of mail this label should catch.',
  color: '#6e7681' // Default swatch color; users can customize per-label
}

/**
 * AI Labels section of Settings: the user-editable classification taxonomy. Each row is a color
 * swatch + name + description + Delete; the model reads the descriptions to sort incoming mail.
 * Edits persist on blur (mirroring the Ollama on-blur pattern). "Re-label inbox" re-runs the model
 * over existing mail on demand; ordinary edits already apply to new mail automatically.
 */
export function AiLabelsSection(): JSX.Element {
  const aiLabels = useStore((s) => s.aiLabels)
  const createAiLabel = useStore((s) => s.createAiLabel)
  const reclassifyMail = useStore((s) => s.reclassifyMail)
  const pushToast = useStore((s) => s.pushToast)
  const [busy, setBusy] = useState(false)
  const [reclassifying, setReclassifying] = useState(false)

  const onAdd = async (): Promise<void> => {
    setBusy(true)
    try {
      // createAiLabel throws on a duplicate name (NULL account_id defeats the table UNIQUE guard).
      await createAiLabel(NEW_AI_LABEL)
    } catch (e) {
      pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const onReclassify = (): void => {
    if (
      reclassifying ||
      !window.confirm(
        'Re-label your inbox now? This re-runs the AI over existing mail using the current labels. Your manual labels are left untouched.'
      )
    )
      return
    void reclassifyMail()
    // Reclassify is fire-and-forget (progress streams via batched labels:assigned). Briefly lock the button
    // so a double-click can't enqueue the whole mailbox twice.
    setReclassifying(true)
    setTimeout(() => setReclassifying(false), 4000)
  }

  return (
    <section className="set-section">
      <div className="set-h">AI Labels</div>
      <p className="set-hint" style={{ marginTop: 0, marginBottom: 14 }}>
        These descriptions tell the AI how to sort your mail — each message gets the single best match.
        Changes apply to new mail automatically; use “Re-label inbox” to re-sort existing mail.
      </p>

      <div className="ai-labels">
        {aiLabels.map((l) => (
          <AiLabelRow key={l.id} label={l} />
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          disabled={busy}
          onClick={() => void onAdd()}
          style={{ ...addBtnStyle, opacity: busy ? 0.55 : 1, cursor: busy ? 'default' : 'pointer' }}
        >
          {busy ? 'Adding…' : '+ Add label'}
        </button>
        <button
          type="button"
          disabled={reclassifying}
          onClick={onReclassify}
          style={{ ...addBtnStyle, opacity: reclassifying ? 0.55 : 1, cursor: reclassifying ? 'default' : 'pointer' }}
        >
          {reclassifying ? 'Re-labeling…' : 'Re-label inbox'}
        </button>
      </div>

      <ListLabelsControl />
    </section>
  )
}

/**
 * "Show as filter tab" — pick which AI labels appear as filter tabs above the inbox list. Backed by
 * the `listLabels` setting (names; `null` = show all). Hiding a label here is purely cosmetic: the
 * AI still applies it, the label still badges rows, you just lose the one-click filter chip.
 * Toggling materializes the current effective set (all, when null) minus/plus the toggled name, so
 * the first change pins an explicit allowlist.
 */
function ListLabelsControl(): JSX.Element {
  const aiLabels = useStore((s) => s.aiLabels)
  const listLabels = useStore((s) => s.settings?.listLabels ?? null)
  const saveSettings = useStore((s) => s.saveSettings)

  const isOn = (name: string): boolean => listLabels === null || listLabels.includes(name)
  const toggle = (name: string): void => {
    const effective = listLabels ?? aiLabels.map((l) => l.name)
    const next = isOn(name)
      ? effective.filter((n) => n !== name)
      : [...effective.filter((n) => n !== name), name]
    void saveSettings({ listLabels: next })
  }

  return (
    <div style={{ marginTop: 24 }}>
      <div className="set-h">Show as filter tab</div>
      <p className="set-hint" style={{ marginTop: 0, marginBottom: 12 }}>
        Pick which labels appear as filter tabs above the inbox list. Hidden labels still apply and
        still badge rows — they just don’t get a one-click filter chip. Tabs that don’t fit collapse
        into a “More ▾” menu.
      </p>
      <div className="list-label-toggles">
        {aiLabels.map((l) => (
          <label key={l.id} className="list-label-toggle">
            <input type="checkbox" checked={isOn(l.name)} onChange={() => toggle(l.name)} />
            <span className="lt-dot" style={{ background: l.color }} />
            <span>{l.name}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

/**
 * One editable AI-label row: color swatch + name input + description textarea + Delete. Edits are
 * held in local draft state and persisted on blur (only when actually changed), so we don't write
 * on every keystroke. Re-seeds when the upstream def changes (e.g. after a refresh).
 */
function AiLabelRow({ label }: { label: AiLabelDef }): JSX.Element {
  const updateAiLabel = useStore((s) => s.updateAiLabel)
  const deleteAiLabel = useStore((s) => s.deleteAiLabel)
  const pushToast = useStore((s) => s.pushToast)
  const [name, setName] = useState(label.name)
  const [description, setDescription] = useState(label.description)
  const [color, setColor] = useState(label.color)
  // The fixed "Other" catch-all can be recolored but never renamed or deleted (it's the classifier's
  // guaranteed fallback target).
  const isFixed = label.name.toLowerCase() === OTHER_AI_LABEL_NAME.toLowerCase()

  useEffect(() => {
    setName(label.name)
    setDescription(label.description)
    setColor(label.color)
  }, [label.name, label.description, label.color])

  const onDelete = (): void => {
    if (window.confirm(`Delete the “${label.name}” label? Mail tagged with it will lose this label.`))
      void deleteAiLabel(label.id)
  }

  return (
    <div className="ai-label-row">
      <input
        type="color"
        aria-label={`Color for ${label.name}`}
        className="ai-label-swatch"
        value={color}
        onChange={(e) => setColor(e.target.value)}
        onBlur={() => {
          if (color !== label.color) void updateAiLabel(label.id, { color })
        }}
      />
      <div className="ai-label-main">
        <input
          type="text"
          aria-label="Label name"
          value={name}
          placeholder="Label name"
          readOnly={isFixed}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (isFixed) return
            const trimmed = name.trim()
            if (trimmed && trimmed !== label.name) {
              // Revert + surface the error if the rename is rejected (e.g. a duplicate name).
              updateAiLabel(label.id, { name: trimmed }).catch((e) => {
                setName(label.name)
                pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
              })
            } else setName(label.name)
          }}
          style={{ ...aiInputStyle, fontWeight: 600 }}
        />
        <textarea
          aria-label={`Description for ${label.name}`}
          value={description}
          placeholder="What kind of mail should this catch?"
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => {
            if (description !== label.description) void updateAiLabel(label.id, { description })
          }}
          className="set-textarea"
          style={{ marginTop: 6, minHeight: 56 }}
        />
      </div>
      {isFixed ? (
        <span
          title="The Other category is fixed and can't be deleted"
          style={{ fontSize: 12, color: 'var(--gray-1)', alignSelf: 'flex-start', opacity: 0.6 }}
        >
          Fixed
        </span>
      ) : (
        <button
          type="button"
          className="btn-reset"
          aria-label={`Delete ${label.name} label`}
          style={{ fontSize: 12, color: 'var(--gray-1)', alignSelf: 'flex-start' }}
          onClick={onDelete}
        >
          Delete
        </button>
      )}
    </div>
  )
}
