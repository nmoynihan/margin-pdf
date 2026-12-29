import { lstat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { LOAD_CONCURRENCY, MAX_DOCUMENT_BYTES, TaskGate } from './limits'
import type { DocumentDescriptor } from './types'
import { readRegularFile } from './local-file'

const reads = new TaskGate(LOAD_CONCURRENCY)
const sizeError = 'PDFs larger than 128 MiB are not supported.'

export async function describePdf(path: string, id: string): Promise<DocumentDescriptor> {
  const info = await lstat(path)
  if (!info.isFile()) throw new Error('This PDF is no longer available.')
  if (info.size > MAX_DOCUMENT_BYTES) throw new Error(sizeError)
  return {
    id,
    name: basename(path),
    location: basename(dirname(path)),
    size: info.size,
    modified: info.mtimeMs,
    revision: `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`,
  }
}

export async function readPdf(
  path: string,
  limit = { maxBytes: MAX_DOCUMENT_BYTES, oversized: sizeError },
) {
  const release = await reads.acquire()
  try {
    return await readRegularFile(path, {
      ...limit,
      canonicalPath: true,
    })
  } finally {
    release()
  }
}
