import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export async function writePrivateFile(path: string, contents: string | Uint8Array) {
  const directory = dirname(path)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = join(directory, `.margin-${randomUUID()}.tmp`)
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      await file.writeFile(contents)
    } finally {
      await file.close()
    }
    await rename(temporary, path)
  } catch (reason) {
    await rm(temporary, { force: true }).catch(() => {})
    throw reason
  }
}
