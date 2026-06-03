import type { MessageId, ThreadId } from './ids'

export interface DigestItem {
  messageId: MessageId
  threadId: ThreadId
  subject: string
  from: string
  snippet: string
  label: string | null
  date: number
}

export interface DigestGroup {
  key: string
  title: string
  summary: string
  items: DigestItem[]
}

export interface Digest {
  generatedAt: number
  windowHours: number
  summary: string
  newCount: number
  actionCount: number
  groups: DigestGroup[]
  usedLLM: boolean
}
