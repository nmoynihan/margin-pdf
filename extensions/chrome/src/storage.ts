import { sanitizeSession } from '../../../src/shared/session'
import { isPdfMark } from '../../../src/shared/marks'
import type { ReaderHost } from '../../../src/shared/reader-host'
import {
  defaultZoomPreset,
  type Skin,
  type TabSnapshot,
  type Theme,
  type ZoomPreset,
} from '../../../src/shared/types'
import { chromeAPI } from './chrome'
import { normalizeTitleDomains, type TitleMode } from './title-rules'

export interface Preferences {
  theme: Theme
  skin: Skin
  defaultZoom: ZoomPreset
  remember: boolean
  titleMode: TitleMode
  titleDomains: string[]
}
export const defaultPreferences: Preferences = {
  theme: 'system',
  skin: 'classic',
  defaultZoom: defaultZoomPreset,
  remember: false,
  titleMode: 'website',
  titleDomains: ['arxiv.org'],
}

export async function readPreferences(): Promise<Preferences> {
  const { preferences } = await chromeAPI.storage.local.get('preferences')
  const value = (preferences ?? {}) as Partial<Preferences>
  const clean = sanitizeSession({ version: 1, ...value })
  let titleDomains = defaultPreferences.titleDomains
  try {
    if (Array.isArray(value.titleDomains))
      titleDomains = normalizeTitleDomains(
        value.titleDomains.filter((entry) => typeof entry === 'string').join('\n'),
      )
  } catch {
    /* Ignore invalid stored domain rules. */
  }
  return {
    theme: clean.theme,
    skin: clean.skin,
    defaultZoom: clean.defaultZoom,
    remember: value.remember === true,
    titleMode:
      value.titleMode === 'all' || value.titleMode === 'domains' ? value.titleMode : 'website',
    titleDomains,
  }
}

export async function readPosition(id: string): Promise<TabSnapshot | undefined> {
  const key = `position:${id}`
  const values = await chromeAPI.storage.local.get(key)
  const entry = values[key] as { snapshot?: unknown } | undefined
  const snapshot = sanitizeSession({ version: 1, tabs: [entry?.snapshot] }).tabs[0]
  return snapshot?.documentId === id ? snapshot : undefined
}

// Serialize writes and deletion so disabling history cannot race a pending position write.
let writes = Promise.resolve()
export function savePosition(snapshot: TabSnapshot): Promise<void> {
  writes = writes
    .catch(() => {})
    .then(async () => {
      if (!(await readPreferences()).remember) return
      await chromeAPI.storage.local.set({
        [`position:${snapshot.documentId}`]: { snapshot, updated: Date.now() },
      })
      // Another reader tab may have disabled history during this asynchronous write.
      if (!(await readPreferences()).remember) {
        await chromeAPI.storage.local.remove(`position:${snapshot.documentId}`)
        return
      }
      const keys = (await chromeAPI.storage.local.getKeys()).filter((key) =>
        key.startsWith('position:'),
      )
      const all = await chromeAPI.storage.local.get(keys)
      const old = Object.entries(all)
        .sort(
          (a, b) =>
            Number((b[1] as { updated: number }).updated) -
            Number((a[1] as { updated: number }).updated),
        )
        .slice(100)
        .map(([key]) => key)
      if (old.length) await chromeAPI.storage.local.remove(old)
    })
  return writes
}

export function forgetPositions(): Promise<void> {
  writes = writes
    .catch(() => {})
    .then(async () => {
      const keys = (await chromeAPI.storage.local.getKeys()).filter((key) =>
        key.startsWith('position:'),
      )
      if (keys.length) await chromeAPI.storage.local.remove(keys)
    })
  return writes
}

const markPrefix = (key: string) => `mark:${key}:`

export const browserMarks: NonNullable<ReaderHost['marks']> = {
  async list(key) {
    const prefix = markPrefix(key)
    const keys = (await chromeAPI.storage.local.getKeys()).filter((name) => name.startsWith(prefix))
    const values = await chromeAPI.storage.local.get(keys)
    return Object.values(values).filter(isPdfMark)
  },
  put: (key, mark) => chromeAPI.storage.local.set({ [`${markPrefix(key)}${mark.id}`]: mark }),
  remove: (key, id) => chromeAPI.storage.local.remove(`${markPrefix(key)}${id}`),
  watch(key, onChange) {
    const prefix = markPrefix(key)
    const listener = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && Object.keys(changes).some((name) => name.startsWith(prefix)))
        onChange()
    }
    chromeAPI.storage.onChanged.addListener(listener)
    return () => chromeAPI.storage.onChanged.removeListener(listener)
  },
}
