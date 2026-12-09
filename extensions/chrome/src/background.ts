import { chromeAPI } from './chrome'
import { forgetTitleTarget, setPdfTabTitle } from './tab-title'
import { serializeSettings, updateHistory } from './history'

void chromeAPI.storage.local
  .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  .catch(console.error)
chromeAPI.tabs.onRemoved.addListener((tabId) => {
  void serializeSettings(() => forgetTitleTarget(tabId)).catch(console.error)
})

chromeAPI.action.onClicked.addListener(() => {
  void chromeAPI.tabs.create({ url: chromeAPI.runtime.getURL('welcome.html') })
})

chromeAPI.runtime.onMessage.addListener((message, sender) => {
  if (!message || typeof message !== 'object') return
  const value = message as Record<string, unknown>
  const page = sender.url?.split(/[?#]/)[0]
  if (
    page !== chromeAPI.runtime.getURL('viewer.html') &&
    page !== chromeAPI.runtime.getURL('welcome.html')
  )
    return
  if (value.type === 'pdf-tab-title')
    return serializeSettings(() => setPdfTabTitle(value, sender)).catch(() => ({ changed: false }))
  if (['position-save', 'positions-clear', 'preferences-save'].includes(value.type as string))
    return updateHistory(value)
})
