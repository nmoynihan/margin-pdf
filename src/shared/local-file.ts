import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { relative } from 'node:path'

interface FileLimit {
  maxBytes: number
  oversized: string
  canonicalPath?: boolean
}

export async function readRegularFile(path: string, limit: FileLimit) {
  // A regular file may be replaced after the caller inspects it. Open pipes
  // without waiting for a writer, then inspect the opened file before reading.
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)
  const file = await open(path, flags)
  try {
    const info = await file.stat()
    if (!info.isFile()) throw new Error('This file is no longer available.')
    if (info.size > limit.maxBytes) throw new Error(limit.oversized)
    if (limit.canonicalPath) {
      const [resolved, current] = await Promise.all([realpath(path), lstat(path)])
      if (relative(path, resolved) || current.dev !== info.dev || current.ino !== info.ino)
        throw new Error('The file location changed. Open it again to continue.')
    }
    const data = Buffer.alloc(info.size)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return data.subarray(0, offset)
  } finally {
    await file.close()
  }
}
