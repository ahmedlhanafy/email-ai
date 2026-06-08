import { useState } from 'react'
import { useStore } from '../store'
import { SNOOZE_PRESETS, fmtWhen } from './snooze'
import type { NudgeKind } from '@shared/domain/reminders'
import type { ThreadId } from '@shared/domain/ids'
import { addBtnStyle, aiInputStyle } from './settings/shared'

const NUDGE_KIND_LABEL: Record<NudgeKind, string> = {
  reminder_due: 'Reminder',
  awaiting_reply_stale: 'Awaiting reply',
  unanswered_important: 'Unanswered',
  action_needed: 'Action needed',
  snooze_returned: 'Back in Inbox'
}

export function NudgesPage(): JSX.Element {
  const nudges = useStore((s) => s.nudges)
  const reminders = useStore((s) => s.reminders)
  const setNudges = useStore((s) => s.setNudges)
  const dismissNudge = useStore((s) => s.dismissNudge)
  const completeReminder = useStore((s) => s.completeReminder)
  const snoozeReminder = useStore((s) => s.snoozeReminder)
  const createReminder = useStore((s) => s.createReminder)
  const openThreadAndSurface = useStore((s) => s.openThreadAndSurface)
  const refreshNudges = useStore((s) => s.refreshNudges)
  const loadReminders = useStore((s) => s.loadReminders)
  const [refreshing, setRefreshing] = useState(false)

  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      // refreshNudges re-runs the detectors in main (surfaces newly-arrived action mail / due
      // reminders); loadReminders re-reads the reminder list. Together they refresh both panels.
      await Promise.all([refreshNudges(), loadReminders()])
    } finally {
      setRefreshing(false)
    }
  }

  // Show pending + snoozed (rescheduled); completed reminders fall off the list.
  const liveReminders = reminders.filter((r) => r.status !== 'done')
  const empty = nudges.length === 0 && liveReminders.length === 0

  const openThread = (threadId: ThreadId | null): void => {
    if (threadId) void openThreadAndSurface(threadId)
    setNudges(false)
  }

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <button type="button" className="btn-reset page-back" onClick={() => setNudges(false)}>
            ← Back
          </button>
          <div className="crumb">Needs you</div>
          <h1>Nudges</h1>
          <p className="lede">Threads quietly waiting on you, and the reminders you set for yourself.</p>
          <button
            type="button"
            className="btn-reset page-refresh"
            onClick={() => void refresh()}
            disabled={refreshing}
          >
            {refreshing ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>

        {empty ? <p className="page-empty">Nothing needs you right now.</p> : null}

        {nudges.map((n) => (
          <div className="nudge" key={n.id}>
            <div className="kind">{NUDGE_KIND_LABEL[n.kind]}</div>
            <div className="n-title">{n.title}</div>
            <div className="n-detail">{n.detail}</div>
            <div className="n-actions">
              {n.threadId ? (
                <button type="button" className="btn-reset primary" onClick={() => openThread(n.threadId)}>
                  Open thread
                </button>
              ) : null}
              <button type="button" className="btn-reset" onClick={() => void dismissNudge(n.id)}>
                Dismiss
              </button>
            </div>
          </div>
        ))}

        {/* Reminders section always shows its header + a "New reminder" affordance so a first
            reminder can be created even when the list is empty. */}
        <div className="page-subhead">Reminders</div>
        <NewReminderRow onCreate={createReminder} />
        {liveReminders.map((r) => {
          const fired = r.firedAt != null
          return (
            <div className="nudge" key={r.id}>
              <div className="n-title">{r.title}</div>
              <div className="n-detail">
                {new Date(r.dueAt).toLocaleString()}
                {fired ? ' · fired' : ''}
              </div>
              <div className="n-actions">
                {r.threadId ? (
                  <button type="button" className="btn-reset primary" onClick={() => openThread(r.threadId)}>
                    Open thread
                  </button>
                ) : null}
                <button type="button" className="btn-reset primary" onClick={() => void completeReminder(r.id)}>
                  Complete
                </button>
                <button
                  type="button"
                  className="btn-reset"
                  onClick={() => {
                    // Reschedule the reminder: +1h default, or a custom local datetime.
                    const next = promptReminderSnooze()
                    if (next != null) void snoozeReminder(r.id, next)
                  }}
                >
                  Snooze
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Due-time choices for a new reminder: the named SNOOZE_PRESETS that resolve to a concrete time
// (the "Custom…" preset returns null from .at(), so it's dropped here to keep the form inline).
const REMINDER_WHEN = SNOOZE_PRESETS.filter((p) => p.at(new Date()) != null)

/**
 * Inline "New reminder" composer for the Reminders panel: a title input + a relative due-time picker
 * (reusing SNOOZE_PRESETS) + Add. createReminder already refreshes the list via loadReminders, so a
 * successful add surfaces the reminder without extra wiring. Defaults to "Tomorrow" (9am).
 */
function NewReminderRow({ onCreate }: { onCreate: (title: string, dueAt: number) => Promise<void> }): JSX.Element {
  const [title, setTitle] = useState('')
  const [when, setWhen] = useState('tomorrow')
  const [busy, setBusy] = useState(false)

  const onAdd = async (): Promise<void> => {
    const trimmed = title.trim()
    const dueAt = REMINDER_WHEN.find((p) => p.key === when)?.at(new Date())
    if (!trimmed || dueAt == null) return
    setBusy(true)
    try {
      await onCreate(trimmed, dueAt)
      setTitle('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="nudge" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <input
        type="text"
        aria-label="Reminder title"
        value={title}
        placeholder="Remind me to…"
        disabled={busy}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void onAdd()
        }}
        style={{ ...aiInputStyle, flex: 1, minWidth: 160 }}
      />
      <select
        aria-label="Remind when"
        value={when}
        disabled={busy}
        onChange={(e) => setWhen(e.target.value)}
        style={{ ...aiInputStyle, width: 'auto', cursor: busy ? 'default' : 'pointer' }}
      >
        {REMINDER_WHEN.map((p) => (
          <option key={p.key} value={p.key}>
            {p.label} · {fmtWhen(p.at(new Date()) as number)}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={busy || !title.trim()}
        onClick={() => void onAdd()}
        style={{ ...addBtnStyle, opacity: busy || !title.trim() ? 0.55 : 1, cursor: busy || !title.trim() ? 'default' : 'pointer' }}
      >
        {busy ? 'Adding…' : 'Add'}
      </button>
    </div>
  )
}

/** Prompt for a reminder reschedule. Returns epoch ms or null. Defaults to +1h on empty. */
function promptReminderSnooze(): number | null {
  const seed = new Date(Date.now() + 60 * 60 * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const seedStr = `${seed.getFullYear()}-${pad(seed.getMonth() + 1)}-${pad(seed.getDate())} ${pad(seed.getHours())}:${pad(seed.getMinutes())}`
  const raw = window.prompt('Remind again at (YYYY-MM-DD HH:MM, local):', seedStr)
  if (raw == null) return null
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/)
  if (!m) return null
  const t = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    0,
    0
  ).getTime()
  return Number.isFinite(t) && t > Date.now() ? t : null
}
