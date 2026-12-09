import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  cleanPdfMark,
  isMarkKey,
  isPdfMark,
  MAX_MARKS_PER_DOCUMENT,
  type PdfMark,
} from '../shared/marks'
import { readRegularFile } from '../shared/local-file'
import { writePrivateFile } from './atomic-file'

export class MarkStore {
  private writes = Promise.resolve()

  constructor(private readonly directory: string) {}

  async list(key: string): Promise<PdfMark[]> {
    try {
      const bytes = await readRegularFile(this.path(key), {
        maxBytes: 128 * 1024 * 1024,
        oversized: 'The saved highlights and notes file is too large.',
      })
      const saved: unknown = JSON.parse(bytes.toString('utf8'))
      if (!Array.isArray(saved) || !saved.every(isPdfMark))
        throw new Error('Could not read the saved highlights and notes.')
      return saved.map(cleanPdfMark)
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw reason
    }
  }

  put(key: string, mark: PdfMark) {
    if (!isPdfMark(mark)) throw new Error('Invalid PDF mark')
    return this.update(key, mark.id, cleanPdfMark(mark))
  }

  remove(key: string, id: string) {
    return this.update(key, id)
  }

  private path(key: string) {
    if (!isMarkKey(key)) throw new Error('Invalid PDF fingerprint')
    return join(this.directory, `${key}.json`)
  }

  private update(key: string, id: string, mark?: PdfMark) {
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        const saved = await this.list(key)
        const marks = saved.filter((entry) => entry.id !== id)
        if (mark && marks.length === saved.length && marks.length >= MAX_MARKS_PER_DOCUMENT)
          throw new Error('This PDF has reached the limit of 1000 highlights and notes.')
        if (mark) marks.push(mark)
        const path = this.path(key)
        if (!marks.length) {
          await rm(path, { force: true })
          return
        }
        await writePrivateFile(path, JSON.stringify(marks))
      })
    return this.writes
  }
}
