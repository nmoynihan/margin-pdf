import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { ReaderHost } from '../../../src/shared/reader-host'
import { externalUrl } from '../../../src/shared/external-url'
import { chromeAPI } from './chrome'
import type { BrowserDocument } from './documents'
import { browserMarks } from './storage'

let current: BrowserDocument | undefined
export function setCurrentDocument(value: BrowserDocument | undefined) {
  current = value
}

export const browserHost: ReaderHost = {
  marks: browserMarks,
  readDocument: async (id) => {
    if (!current || current.descriptor.id !== id) throw new Error('Please reopen this PDF.')
    // PDF.js transfers this copy to its worker. Retain the source for retry and download.
    return { bytes: current.bytes.slice(), markKey: id }
  },
  assetUrl: (path) => chromeAPI.runtime.getURL(`pdfjs/${path}`),
  createWorker: async () => {
    const port = new Worker(workerURL, { type: 'module' })
    return { port, dispose: () => port.terminate() }
  },
  openExternal: async (url) => {
    await chromeAPI.tabs.create({ url: externalUrl(url) })
  },
  toggleFullscreen: async () => {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  },
}
