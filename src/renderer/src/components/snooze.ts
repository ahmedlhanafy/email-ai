/**
 * Snooze preset computation. Every absolute wake time is computed in LOCAL time at selection moment
 * (not when the menu opened) so "Tomorrow 9am" always means the user's local 9:00.
 */

export interface SnoozePreset {
  key: string
  label: string
  /** Compute the absolute epoch-ms wake time for `now` (local), or null for the Custom entry. */
  at: (now: Date) => number | null
}

/** Set a Date to HH:MM:00.000 local on the same calendar day and return its epoch ms. */
function atLocalTime(d: Date, hours: number, minutes = 0): number {
  const c = new Date(d)
  c.setHours(hours, minutes, 0, 0)
  return c.getTime()
}

/** Days (0..6, local) to add to reach the next given weekday (Mon=1, Sat=6); 7 if today is that day. */
function daysUntil(now: Date, weekday: number): number {
  const delta = (weekday - now.getDay() + 7) % 7
  return delta === 0 ? 7 : delta
}

export const SNOOZE_PRESETS: SnoozePreset[] = [
  { key: 'later', label: 'Later today', at: (now) => now.getTime() + 3 * 60 * 60 * 1000 },
  {
    key: 'tomorrow',
    label: 'Tomorrow',
    at: (now) => {
      const d = new Date(now)
      d.setDate(d.getDate() + 1)
      return atLocalTime(d, 9)
    }
  },
  {
    key: 'weekend',
    label: 'This weekend',
    at: (now) => {
      const d = new Date(now)
      d.setDate(d.getDate() + daysUntil(now, 6 /* Saturday */))
      return atLocalTime(d, 9)
    }
  },
  {
    key: 'nextweek',
    label: 'Next week',
    at: (now) => {
      const d = new Date(now)
      d.setDate(d.getDate() + daysUntil(now, 1 /* Monday */))
      return atLocalTime(d, 9)
    }
  },
  { key: 'custom', label: 'Custom…', at: () => null }
]

/** Format a wake time for toasts/menu hints: "Tomorrow 9:00 AM" granularity, local. */
export function fmtWhen(ms: number): string {
  const d = new Date(ms)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return time
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`
}

/**
 * Prompt for a custom datetime (local) and return its epoch ms, or null if cancelled/invalid.
 * Uses a native prompt seeded with a `datetime-local`-ish value; kept dependency-free.
 */
export function promptCustomSnooze(): number | null {
  const seed = new Date(Date.now() + 60 * 60 * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const seedStr = `${seed.getFullYear()}-${pad(seed.getMonth() + 1)}-${pad(seed.getDate())} ${pad(seed.getHours())}:${pad(seed.getMinutes())}`
  const raw = window.prompt('Snooze until (YYYY-MM-DD HH:MM, local time):', seedStr)
  if (!raw) return null
  // Parse "YYYY-MM-DD HH:MM" (or with a 'T') as LOCAL time.
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/)
  if (!m) return null
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0)
  const t = dt.getTime()
  if (!Number.isFinite(t) || t <= Date.now()) return null
  return t
}
