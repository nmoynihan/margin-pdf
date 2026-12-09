import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPdfMark, type PdfMark } from '../shared/marks'

export class MarkStore {
  private writes = Promise.resolve()

  constructor(private readonly directory: string) {}

  async list(key: string): Promise<PdfMark[]> {
    try {
      const saved: unknown = JSON.parse(await readFile(this.path(key), 'utf8'))
      if (!Array.isArray(saved) || !saved.every(isPdfMark))
        throw new Error('Could not read the saved highlights and notes.')
      return saved
    } catch (reason) {
      if ((reason as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw reason
    }
  }

  put(key: string, mark: PdfMark) {
    return this.update(key, mark.id, mark)
  }

  remove(key: string, id: string) {
    return this.update(key, id)
  }

  private path(key: string) {
    return join(this.directory, `${key}.json`)
  }

  private update(key: string, id: string, mark?: PdfMark) {
    this.writes = this.writes
      .catch(() => {})
      .then(async () => {
        const marks = (await this.list(key)).filter((entry) => entry.id !== id)
        if (mark) marks.push(mark)
        const path = this.path(key)
        if (!marks.length) {
          await rm(path, { force: true })
          return
        }
        await mkdir(this.directory, { recursive: true })
        const temporary = `${path}.tmp`
        await writeFile(temporary, JSON.stringify(marks), { mode: 0o600 })
        await rename(temporary, path)
      })
    return this.writes
  }
}
