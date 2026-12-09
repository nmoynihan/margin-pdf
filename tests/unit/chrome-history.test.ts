import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { initialPosition } from '../../src/shared/types'

let storage: Map<string, unknown>
beforeEach(() => {
  storage = new Map([['preferences', { remember: true }]])
  vi.resetModules()
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (keys: string[]) =>
          Object.fromEntries(
            keys.filter((key) => storage.has(key)).map((key) => [key, storage.get(key)]),
          ),
        getKeys: async () => [...storage.keys()],
        set: async (values: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(values)) storage.set(key, value)
        },
        remove: async (keys: string[]) => {
          for (const key of keys) storage.delete(key)
        },
      },
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

const snapshot = {
  documentId: 'a'.repeat(64),
  panes: [{ id: 'main', position: initialPosition() }],
  activePaneId: 'main',
  orientation: 'horizontal',
  ratio: 0.5,
}

it('honours clear across tabs and rejects saved positions from before it', async () => {
  const { updateHistory } = await import('../../extensions/chrome/src/history')
  const save = { type: 'position-save', snapshot, generation: '' }
  const key = `position:${snapshot.documentId}`
  await expect(updateHistory(save)).resolves.toEqual({})
  expect(storage.has(key)).toBe(true)
  await Promise.all([updateHistory({ type: 'positions-clear' }), updateHistory(save)])
  expect(storage.has(key)).toBe(false)
  await updateHistory({ ...save, generation: storage.get('historyGeneration') })
  expect(storage.has(key)).toBe(true)
})

it('keeps history disabled when another tab only changes its theme', async () => {
  const { updateHistory } = await import('../../extensions/chrome/src/history')
  await Promise.all([
    updateHistory({ type: 'preferences-save', patch: { remember: false } }),
    updateHistory({ type: 'preferences-save', patch: { theme: 'dark' } }),
  ])
  expect(storage.get('preferences')).toMatchObject({ remember: false, theme: 'dark' })
  await updateHistory({
    type: 'position-save',
    snapshot,
    generation: storage.get('historyGeneration'),
  })
  expect(storage.has(`position:${snapshot.documentId}`)).toBe(false)
})
