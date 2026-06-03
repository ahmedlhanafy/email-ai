import type { MessageId, ThreadId } from './ids'

export interface Citation {
  messageId: MessageId
  threadId: ThreadId
  subject: string
  from: string
  date: number
  snippet: string
}

export interface AskResult {
  answer: string
  citations: Citation[]
  usedLLM: boolean
  /** true when no relevant evidence was found (honest "I don't know"). */
  noEvidence: boolean
}
