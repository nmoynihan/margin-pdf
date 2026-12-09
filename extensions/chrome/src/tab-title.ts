import { chromeAPI } from './chrome'
import { readPreferences } from './storage'
import { shouldUsePdfTitle } from './title-rules'

const titleKey = (tabId: number) => `title-target:${tabId}`

function changeTitle(title: string | null, originalUrl: string | null) {
  // For a new title, confirm the current page after checking permissions.
  // Restoration can also target an exact document that was modified before.
  if (originalUrl && location.href.split('#')[0] !== originalUrl.split('#')[0]) return false
  const state = globalThis as unknown as { __marginPdfTitle?: string }
  if (title === null) {
    if (state.__marginPdfTitle === undefined) return false
    document.title = state.__marginPdfTitle
    delete state.__marginPdfTitle
  } else {
    state.__marginPdfTitle ??= document.title
    document.title = title
  }
  return true
}

export const forgetTitleTarget = (tabId: number) =>
  chromeAPI.storage.session.remove(titleKey(tabId))

export async function revokeTitleAccess() {
  const storage = chromeAPI.storage.session
  const keys = (await storage.getKeys()).filter((key) => key.startsWith('title-target:'))
  const targets = await storage.get(keys)
  await Promise.allSettled(
    Object.entries(targets).map(async ([key, documentId]) => {
      if (typeof documentId !== 'string') return
      const tabId = Number(key.slice('title-target:'.length))
      await chromeAPI.scripting.executeScript({
        target: { tabId, documentIds: [documentId] },
        args: [null, null],
        func: changeTitle,
      })
    }),
  )
  if (keys.length) await storage.remove(keys)
  const { origins = [] } = await chromeAPI.permissions.getAll()
  const optional = origins.filter((origin) => /^https?:\/\//.test(origin))
  if (optional.length && !(await chromeAPI.permissions.remove({ origins: optional })))
    throw new Error('Chrome could not remove PDF title site access. Try again.')
}

export async function setPdfTabTitle(
  message: unknown,
  sender: { url?: string; tab?: { id?: number } },
): Promise<{ changed: boolean }> {
  if (!message || typeof message !== 'object') return { changed: false }
  const value = message as { title?: unknown; originalUrl?: unknown }
  if (
    sender.url?.split(/[?#]/)[0] !== chromeAPI.runtime.getURL('viewer.html') ||
    sender.tab?.id === undefined ||
    !Number.isSafeInteger(sender.tab.id) ||
    typeof value.originalUrl !== 'string' ||
    value.originalUrl.length > 8192 ||
    !(value.title === null || (typeof value.title === 'string' && value.title.length <= 1024))
  )
    return { changed: false }
  const url = new URL(value.originalUrl)
  if (!['http:', 'https:'].includes(url.protocol)) return { changed: false }
  const preferences = await readPreferences()
  if (
    value.title !== null &&
    !shouldUsePdfTitle(url.href, preferences.titleMode, preferences.titleDomains)
  )
    return { changed: false }
  if (!(await chromeAPI.permissions.contains({ origins: [`${url.protocol}//${url.hostname}/*`] })))
    return { changed: false }
  const result = await chromeAPI.scripting.executeScript({
    target: { tabId: sender.tab.id, frameIds: [0] },
    args: [value.title, value.originalUrl],
    func: changeTitle,
  })
  const changed = result.find((entry) => entry.result === true)
  if (changed) {
    if (value.title === null) await forgetTitleTarget(sender.tab.id)
    else await chromeAPI.storage.session.set({ [titleKey(sender.tab.id)]: changed.documentId })
  }
  return { changed: Boolean(changed) }
}
