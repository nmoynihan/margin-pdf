import type { AppCommand } from './types'

interface ZoomKey {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  isComposing?: boolean
}

export function readingShortcut(event: KeyboardEvent, platform: string): AppCommand | null {
  if (event.isComposing || event.defaultPrevented) return null
  const modified = event.ctrlKey || (platform === 'darwin' && event.metaKey)
  if (modified) {
    if (event.code === 'KeyG') {
      if (event.altKey) return event.shiftKey ? null : 'go-to-page'
      return event.shiftKey ? 'find-previous' : 'find-next'
    }
    if (event.code === 'Digit0') {
      if (event.altKey && !event.shiftKey) return 'actual-size'
      if (event.shiftKey && !event.altKey) return 'fit-page'
    }
    return null
  }
  if (event.altKey || event.shiftKey || event.metaKey) return null
  if (!(event.target instanceof HTMLElement) || !event.target.matches('.pdf-container')) return null
  if (event.key.toLowerCase() === 'j') return 'next-page'
  if (event.key.toLowerCase() === 'k') return 'previous-page'
  return null
}

export function zoomShortcut(input: ZoomKey, platform: string): 'zoom-in' | 'zoom-out' | null {
  if (
    input.isComposing ||
    input.altKey ||
    !(input.ctrlKey || (platform === 'darwin' && input.metaKey))
  )
    return null
  if (['+', '='].includes(input.key) || input.code === 'NumpadAdd') return 'zoom-in'
  if (input.key === '-' || input.code === 'NumpadSubtract') return 'zoom-out'
  return null
}
