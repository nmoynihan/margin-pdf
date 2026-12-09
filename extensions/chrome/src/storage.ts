import { sanitizeSession } from '../../../src/shared/session'
import { cleanPdfMark, isMarkKey, isPdfMark } from '../../../src/shared/marks'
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
  historyGeneration: string
}

export type PreferencesPatch = Partial<Omit<Preferences, 'historyGeneration'>>
export const defaultPreferences: Preferences = {
  theme: 'system',
  skin: 'classic',
  defaultZoom: defaultZoomPreset,
  remember: false,
  titleMode: 'website',
  titleDomains: ['arxiv.org'],
  historyGeneration: '',
}

export function normalizePreferences(preferences: unknown, generation: unknown): Preferences {
  const value = (
    preferences && typeof preferences === 'object' ? preferences : {}
  ) as Partial<Preferences>
  const clean = sanitizeSession({
    version: 1,
    theme: value.theme,
    skin: value.skin,
    defaultZoom: value.defaultZoom,
  })
  let titleDomains = defaultPreferences.titleDomains
  try {
    if (Array.isArray(value.titleDomains) && value.titleDomains.length <= 100)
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
    historyGeneration: typeof generation === 'string' ? generation : '',
  }
}

export async function readPreferences(): Promise<Preferences> {
  const { preferences, historyGeneration } = await chromeAPI.storage.local.get([
    'preferences',
    'historyGeneration',
  ])
  return normalizePreferences(preferences, historyGeneration)
}

export async function readPosition(id: string): Promise<TabSnapshot | undefined> {
  const key = `position:${id}`
  const values = await chromeAPI.storage.local.get(key)
  const entry = values[key] as { snapshot?: unknown } | undefined
  const snapshot = sanitizeSession({ version: 1, tabs: [entry?.snapshot] }).tabs[0]
  return snapshot?.documentId === id ? snapshot : undefined
}

async function writePreferenceState(message: Record<string, unknown>) {
  const reply = (await chromeAPI.runtime.sendMessage(message)) as { error?: string } | undefined
  if (!reply) throw new Error('Could not reach the reader settings. Try again.')
  if (reply.error) throw new Error(reply.error)
}

export const savePosition = (snapshot: TabSnapshot, generation: string) =>
  writePreferenceState({ type: 'position-save', snapshot, generation })

export const forgetPositions = () => writePreferenceState({ type: 'positions-clear' })

export const savePreferences = (patch: PreferencesPatch) =>
  writePreferenceState({ type: 'preferences-save', patch })

const markPrefix = (key: string) => `mark:${key}:`

export const browserMarks: NonNullable<ReaderHost['marks']> = {
  async list(key) {
    const prefix = markPrefix(key)
    const keys = (await chromeAPI.storage.local.getKeys()).filter((name) => name.startsWith(prefix))
    const values = await chromeAPI.storage.local.get(keys)
    return Object.values(values).filter(isPdfMark).map(cleanPdfMark)
  },
  put: async (key, mark) => {
    if (!isMarkKey(key) || !isPdfMark(mark)) throw new Error('Invalid PDF mark')
    await chromeAPI.storage.local.set({ [`${markPrefix(key)}${mark.id}`]: cleanPdfMark(mark) })
  },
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
