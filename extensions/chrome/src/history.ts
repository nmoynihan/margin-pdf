import { isMarkKey } from '../../../src/shared/marks'
import { sanitizeSession } from '../../../src/shared/session'
import { chromeAPI } from './chrome'
import { normalizePreferences, readPreferences } from './storage'
import { revokeTitleAccess } from './tab-title'

// Every reader shares this queue in the background worker. A generation
// invalidates snapshots that were captured before another tab cleared history.
let writes: Promise<unknown> = Promise.resolve()
const maxPositions = 100
const positionKeys = async () =>
  (await chromeAPI.storage.local.getKeys()).filter((key) => key.startsWith('position:'))

async function clearPositions() {
  const keys = await positionKeys()
  if (keys.length) await chromeAPI.storage.local.remove(keys)
  await chromeAPI.storage.local.set({ historyGeneration: crypto.randomUUID() })
}

export function serializeSettings<T>(operation: () => Promise<T>) {
  const result = writes.then(operation)
  writes = result.catch(() => {})
  return result
}

export function updateHistory(message: Record<string, unknown>) {
  return serializeSettings(async () => {
    switch (message.type) {
      case 'positions-clear':
        return clearPositions()
      case 'preferences-save': {
        const previous = await readPreferences()
        if (!message.patch || typeof message.patch !== 'object')
          throw new Error('Invalid reader settings.')
        const { historyGeneration: _, ...preferences } = normalizePreferences(
          { ...previous, ...message.patch },
          undefined,
        )
        await chromeAPI.storage.local.set({ preferences })
        if (previous.remember && !preferences.remember) await clearPositions()
        if ('titleMode' in message.patch && preferences.titleMode === 'website')
          await revokeTitleAccess()
        return
      }
      case 'position-save': {
        const { remember, historyGeneration } = await readPreferences()
        if (!remember || message.generation !== historyGeneration) return
        const snapshot = sanitizeSession({ version: 1, tabs: [message.snapshot] }).tabs[0]
        if (!snapshot || !isMarkKey(snapshot.documentId))
          throw new Error('Invalid reading position.')
        await chromeAPI.storage.local.set({
          [`position:${snapshot.documentId}`]: { snapshot, updated: Date.now() },
        })
        const keys = await positionKeys()
        if (keys.length <= maxPositions) return
        const all = await chromeAPI.storage.local.get(keys)
        const updated = (value: unknown) => (value as { updated?: number } | null)?.updated ?? 0
        const old = Object.entries(all)
          .sort((a, b) => updated(b[1]) - updated(a[1]))
          .slice(maxPositions)
          .map(([key]) => key)
        if (old.length) await chromeAPI.storage.local.remove(old)
      }
    }
  }).then(
    () => ({}),
    (reason: Error) => ({ error: reason.message }),
  )
}
