import type { Message } from './model'

export interface SearchResultItem {
  message: Message
  score: number
}
