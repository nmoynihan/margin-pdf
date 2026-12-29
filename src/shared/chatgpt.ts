export const MAX_CHATGPT_PDF_BYTES = 49_999_999
export const MAX_CHATGPT_EXCERPT = 16_000
export const MAX_CHATGPT_QUESTION = 4_000

export interface ChatGPTExcerpt {
  text: string
  pages: string
}

export interface ChatGPTQuestion {
  id: string
  question: string
  excerpt?: ChatGPTExcerpt
  pdf?: { documentId: string; fingerprint: string }
}

export interface ChatGPTSession {
  account?: string
  planEnabled: boolean
  saved: boolean
}

export interface ChatGPTDesktop {
  menu(): Promise<boolean>
  session(): Promise<ChatGPTSession>
  connect(): Promise<ChatGPTSession>
  cancelConnect(): Promise<void>
  disconnect(): Promise<boolean>
  ask(question: ChatGPTQuestion): Promise<void>
  stop(id: string): Promise<void>
  onAnswer(callback: (event: { id: string; text: string }) => void): () => void
}
