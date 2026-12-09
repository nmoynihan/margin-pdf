import {
  getDocument,
  PDFWorker,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from 'pdfjs-dist'
import { readerHost } from '../host'
import type { DocumentDescriptor } from '../../../shared/types'
import {
  LOAD_CONCURRENCY,
  MAX_DOCUMENT_BYTES,
  MAX_LOADED_BYTES,
  MAX_LOADED_DOCUMENTS,
  TaskGate,
} from '../../../shared/limits'
import { DestinationResolver } from './destinations'

const loads = new TaskGate(LOAD_CONCURRENCY)
let retainedBytes = 0
const retainedDocuments = new Map<string, number>()
const LOAD_TIMEOUT_MS = 45_000

export interface LoadedDocument {
  descriptor: DocumentDescriptor
  pdf: PDFDocumentProxy
  resolver: DestinationResolver
  title: string
  outline: Awaited<ReturnType<PDFDocumentProxy['getOutline']>> | null
  labels: string[] | null
  markKey?: string
  destroy(): Promise<void>
}

export function startDocument(
  descriptor: DocumentDescriptor,
  onPassword: (submit: (password: string) => void, incorrect: boolean) => void,
) {
  let loadingTask: PDFDocumentLoadingTask | undefined
  let workerResource: Awaited<ReturnType<ReturnType<typeof readerHost>['createWorker']>> | undefined
  let worker: PDFWorker | undefined
  let disposal: Promise<void> | undefined
  const destroy = () => {
    return (disposal ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        if (loadingTask)
          await Promise.race([
            loadingTask.destroy(),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 1500)
            }),
          ])
      } finally {
        clearTimeout(timer)
        try {
          worker?.destroy()
        } finally {
          workerResource?.dispose()
          releaseBudget()
        }
      }
    })())
  }
  const abort = new AbortController()
  let reserved = false
  let reservedBytes = descriptor.size
  const releaseBudget = () => {
    if (!reserved) return
    reserved = false
    retainedBytes -= reservedBytes
    const references = (retainedDocuments.get(descriptor.id) ?? 1) - 1
    if (references) retainedDocuments.set(descriptor.id, references)
    else retainedDocuments.delete(descriptor.id)
  }
  const promise = (async (): Promise<LoadedDocument> => {
    const release = await loads.acquire(abort.signal)
    try {
      abort.signal.throwIfAborted()
      if (descriptor.size > MAX_DOCUMENT_BYTES)
        throw new Error('PDFs larger than 128 MiB are not supported.')
      if (
        (!retainedDocuments.has(descriptor.id) && retainedDocuments.size >= MAX_LOADED_DOCUMENTS) ||
        retainedBytes + descriptor.size > MAX_LOADED_BYTES
      )
        throw new Error('The document loading budget is full. Close another paper and try again.')
      retainedBytes += descriptor.size
      // Stage a replacement for an existing tab without consuming a ninth tab slot.
      // Both versions still count against the actual aggregate byte budget.
      retainedDocuments.set(descriptor.id, (retainedDocuments.get(descriptor.id) ?? 0) + 1)
      reserved = true
      const host = readerHost()
      const { bytes: data, markKey } = await host.readDocument(descriptor.id)
      abort.signal.throwIfAborted()
      if (retainedBytes - reservedBytes + data.byteLength > MAX_LOADED_BYTES)
        throw new Error('The document loading budget is full. Close another paper and try again.')
      retainedBytes += data.byteLength - reservedBytes
      reservedBytes = data.byteLength
      // Explicit local worker avoids PDF.js's blob wrapper for custom app:// origins.
      const resource = await host.createWorker()
      if (abort.signal.aborted) {
        resource.dispose()
        abort.signal.throwIfAborted()
      }
      workerResource = resource
      // @ts-expect-error PDF.js runtime accepts Worker; its constructor declaration infers null.
      worker = new PDFWorker({ port: workerResource.port })
      loadingTask = getDocument({
        worker,
        data,
        useWorkerFetch: host.useWorkerFetch,
        cMapUrl: host.assetUrl('cmaps/'),
        cMapPacked: true,
        standardFontDataUrl: host.assetUrl('standard_fonts/'),
        wasmUrl: host.assetUrl('wasm/'),
        iccUrl: host.assetUrl('iccs/'),
        enableXfa: false,
        canvasMaxAreaInBytes: 32 * 1024 * 1024,
      })
      const task = loadingTask
      let timer: ReturnType<typeof setTimeout> | undefined
      const arm = () => {
        clearTimeout(timer)
        timer = setTimeout(
          () => abort.abort(new Error('The PDF took too long to open. Try opening it again.')),
          LOAD_TIMEOUT_MS,
        )
      }
      task.onPassword = (submit: (value: string) => void, reason: number) => {
        clearTimeout(timer)
        onPassword((value) => {
          if (abort.signal.aborted) return
          arm()
          submit(value)
        }, reason === 2)
      }
      const timedOut = new Promise<never>((_resolve, reject) => {
        abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true })
      })
      arm()
      const { pdf, metadata, outline, labels } = await Promise.race([
        task.promise.then(async (pdf) => {
          const [metadata, outline, labels] = await Promise.allSettled([
            pdf.getMetadata(),
            pdf.getOutline(),
            pdf.getPageLabels(),
          ])
          return { pdf, metadata, outline, labels }
        }),
        timedOut,
      ]).finally(() => clearTimeout(timer))
      const info =
        metadata.status === 'fulfilled' ? (metadata.value.info as { Title?: unknown }) : null
      const visibleTitle = (value: string) =>
        value
          .slice(0, 1024)
          .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
          .trim()
      const title =
        (typeof info?.Title === 'string' && visibleTitle(info.Title)) ||
        visibleTitle(descriptor.name.replace(/\.pdf$/i, '')) ||
        'Document'
      const resolver = new DestinationResolver(pdf)
      return {
        descriptor,
        pdf,
        resolver,
        title,
        outline: outline.status === 'fulfilled' ? outline.value : null,
        labels: labels.status === 'fulfilled' ? labels.value : null,
        markKey,
        async destroy() {
          resolver.clear()
          await destroy()
        },
      }
    } catch (error) {
      await destroy()
      throw error
    } finally {
      release()
    }
  })()
  return {
    promise,
    async cancel() {
      abort.abort()
      await destroy()
    },
  }
}
