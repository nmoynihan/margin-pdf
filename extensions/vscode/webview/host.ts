import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'
import PageBoxWorker from './page-box-worker?worker&inline'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { HostMessage, WebviewMessage, WebviewRequests } from '../../../src/shared/vscode'
import type { ReaderHost } from '../../../src/shared/reader-host'

declare function acquireVsCodeApi(): {
  postMessage(message: WebviewMessage): void
  setState(state: unknown): void
}
const vscode = acquireVsCodeApi()
let sequence = 0
const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
const listeners = new Set<(message: HostMessage) => void>()
window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  // VS Code shadows window.parent inside the content frame. Its enclosing
  // same-origin frame delivers host messages through the browser.
  if (
    !event.isTrusted ||
    event.source === window ||
    event.origin !== window.origin ||
    !event.data ||
    typeof event.data !== 'object'
  )
    return
  const message = event.data
  if (message.type === 'result') {
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) request?.reject(new Error(message.error))
    else request?.resolve(message.value)
  } else for (const listener of listeners) listener(message)
})

export function request<K extends keyof WebviewRequests>(
  method: K,
  args: WebviewRequests[K]['args'],
): Promise<WebviewRequests[K]['result']> {
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('The VS Code host did not respond. Reopen this PDF to retry.'))
    }, 30_000)
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer)
        resolve(value as WebviewRequests[K]['result'])
      },
      reject: (error) => {
        clearTimeout(timer)
        reject(error)
      },
    })
    vscode.postMessage({ type: 'request', id, method, args })
  })
}

export function subscribe(listener: (message: HostMessage) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const post = (message: WebviewMessage) => vscode.postMessage(message)
export const setState = (state: unknown) => vscode.setState(state)
const assets = document.querySelector<HTMLMetaElement>('meta[name="margin-assets"]')!.content
const pageBoxes = new WeakMap<PDFDocumentProxy, Promise<Array<number[] | null>>>()

async function readPageBoxes(pdf: PDFDocumentProxy) {
  const data = await pdf.getData()
  const worker = new PageBoxWorker()
  try {
    return await new Promise<Array<number[] | null>>((resolve, reject) => {
      const finish = (boxes: Array<number[] | null> | null) => {
        clearTimeout(timer)
        if (boxes) resolve(boxes)
        else reject(new Error('Could not read the PDF page sizes for SyncTeX.'))
      }
      const timer = setTimeout(() => finish(null), 10_000)
      worker.onmessage = ({ data }) => finish(data)
      worker.onerror = () => finish(null)
      try {
        worker.postMessage(data, [data.buffer])
      } catch {
        finish(null)
      }
    })
  } finally {
    worker.terminate()
  }
}

export const webviewHost: ReaderHost = {
  // VS Code's resource service worker associates requests with the webview frame.
  // Let PDF.js fetch auxiliary files there and send bytes to its PDF worker.
  useWorkerFetch: false,
  readDocument: async () => ({ bytes: new Uint8Array(await request('read', undefined)) }),
  assetUrl: (path) => `${assets}${path}`,
  createWorker: async () => {
    const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
    try {
      const port = new Worker(url, { type: 'module' })
      return {
        port,
        dispose: () => {
          port.terminate()
          URL.revokeObjectURL(url)
        },
      }
    } catch (error) {
      URL.revokeObjectURL(url)
      throw error
    }
  },
  openExternal: (url) => request('external', url),
  sync: {
    async pageBox(pdf, page) {
      let result = pageBoxes.get(pdf)
      if (!result) {
        result = readPageBoxes(pdf)
        pageBoxes.set(pdf, result)
        void result.catch(() => pageBoxes.delete(pdf))
      }
      const box = (await result)[page - 1]
      if (!box) throw new Error('SyncTeX returned a page without usable PDF coordinates.')
      return box
    },
    toSource: (document, point) => request('reverse', { point, revision: document.revision }),
  },
}
