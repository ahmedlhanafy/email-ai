import type { Message } from '@shared/domain/model'
import type { AiLabelName } from '@shared/domain/model'

export interface LabelGuess {
  label: AiLabelName
  confidence: number
}

/**
 * Deterministic rule-based classifier. Always available (no model needed) and used as the fallback
 * whenever the LLM labeler is unavailable or returns an invalid label.
 */
export function heuristicLabel(m: Message): LabelGuess {
  const subject = m.subject.toLowerCase()
  const body = m.bodyText.toLowerCase()
  const text = `${subject} ${body}`
  const from = m.from.email.toLowerCase()
  const fromName = (m.from.name ?? '').toLowerCase()

  const has = (re: RegExp): boolean => re.test(text)

  // Order matters: most specific first.
  if (has(/\b(standup|stand-up|meeting|calendar invite|invitation:|reschedul|moved to \d|1:1|sync\b)/)) {
    return { label: 'Meeting', confidence: 0.7 }
  }
  if (has(/\b(receipt|invoice|payment|charged|order #|order confirmation|itinerary|confirmation #|subscription)\b/)) {
    // overdue/past-due invoices still demand action
    if (has(/\b(overdue|past due|action required|remit|please pay)\b/)) {
      return { label: 'Action needed', confidence: 0.72 }
    }
    return { label: 'Receipt', confidence: 0.66 }
  }
  if (
    has(/\b(newsletter|digest|weekly|unsubscribe|read online|this week in)\b/) ||
    /newsletter|digest|no-?reply|noreply/.test(from)
  ) {
    return { label: 'Newsletter', confidence: 0.62 }
  }
  if (has(/\b(lunch|coffee|dinner|drinks|grab a bite|hang out|catch up|weekend|ramen)\b/)) {
    return { label: 'Social', confidence: 0.6 }
  }
  if (
    has(
      /\b(please|could you|can you|confirm|review|sign|countersign|approve|need (you|your)|let me know|by (friday|thursday|monday|tuesday|wednesday|eod|tomorrow|end of week)|overdue|action required|deadline)\b/
    ) ||
    /\?\s*$/.test(subject)
  ) {
    return { label: 'Action needed', confidence: 0.68 }
  }
  if (has(/\b(security alert|new sign-?in|welcome|notification|passed|ci\b|alert)\b/) || /no-?reply|noreply/.test(from)) {
    return { label: 'FYI', confidence: 0.55 }
  }
  // friendly note from a person → Social, else FYI
  if (fromName && !from.includes('no-reply')) return { label: 'Social', confidence: 0.5 }
  return { label: 'FYI', confidence: 0.5 }
}
