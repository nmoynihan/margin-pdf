import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { MarkStore } from '../../src/main/MarkStore'
import { validateArguments } from '../../src/main/security'
import type { PdfMark } from '../../src/shared/marks'

it('preserves independent PDF marks when saves overlap and the store is reopened', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'margin-marks-'))
  const key = 'a'.repeat(64)
  const highlight: PdfMark = {
    id: randomUUID(),
    pages: [{ page: 3, rects: [[0.1, 0.2, 0.3, 0.4]] }],
    quote: 'An example',
    note: '',
  }
  const note: PdfMark = {
    id: randomUUID(),
    pages: [{ page: 4, rects: [] }],
    quote: '',
    note: 'Check the references',
  }
  try {
    const store = new MarkStore(directory)
    expect(await store.list(key)).toEqual([])
    await Promise.all([store.put(key, highlight), store.put(key, note)])
    const revised = { ...highlight, note: 'Follow up' }
    await Promise.all([store.put(key, revised), store.remove(key, note.id)])
    expect(await new MarkStore(directory).list(key)).toEqual([revised])
    expect(await store.list('b'.repeat(64))).toEqual([])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('checks the fingerprint, mark ID, and coordinates at the desktop boundary', () => {
  const key = 'a'.repeat(64)
  const id = randomUUID()
  expect(() => validateArguments('list-marks', ['../reader-state'])).toThrow()
  expect(() => validateArguments('delete-mark', [key, '../other'])).toThrow()
  expect(() => validateArguments('delete-mark', [key, id])).not.toThrow()
  expect(() =>
    validateArguments('save-mark', [
      key,
      {
        id,
        pages: [{ page: 1, rects: [[0, 0, 1, Infinity]] }],
        quote: 'Selection',
        note: '',
      },
    ]),
  ).toThrow()
})
