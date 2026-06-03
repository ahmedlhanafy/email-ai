export type EmbedBackend = 'transformers' | 'hash'

export interface AICapabilities {
  embedModel: string
  embedDim: number
  embedBackend: EmbedBackend
  chatModel: string | null
  chatAvailable: boolean
}
