import type { PdfMark } from './marks'
import type { DocumentDescriptor, DocumentPayload } from './types'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { ChatGPTDesktop } from './chatgpt'

/** Coordinates are in unrotated page points, measured from the top-left. */
export interface PdfPoint {
  page: number
  x: number
  y: number
}

export interface SyncTarget extends PdfPoint {
  requestId: number
  width: number
  height: number
  pageBox?: number[]
  revision?: string
}

export interface ReaderHost {
  chatgpt?: ChatGPTDesktop
  readDocument(id: string): Promise<DocumentPayload>
  assetUrl(path: string): string
  createWorker(): Promise<{ port: Worker; dispose(): void }>
  useWorkerFetch?: boolean
  openExternal(url: string): Promise<void>
  toggleFullscreen?: () => Promise<void>
  restart?: () => Promise<void>
  sync?: {
    pageBox(pdf: PDFDocumentProxy, page: number): Promise<number[]>
    toSource(document: DocumentDescriptor, point: PdfPoint): Promise<void>
  }
  marks?: {
    list(key: string): Promise<PdfMark[]>
    put(key: string, mark: PdfMark): Promise<void>
    remove(key: string, id: string): Promise<void>
    watch?(key: string, onChange: () => void): () => void
  }
}
