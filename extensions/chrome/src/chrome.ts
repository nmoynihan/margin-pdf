// Small, explicit surface shared by the viewer and the extension service worker.
// mimeHandler is available from Chrome 151, the extension's minimum version.
export interface StreamInfo {
  tabId: number
  originalUrl: string
  streamUrl: string
  embedded: boolean
  responseHeaders: Record<string, string>
}

interface ZoomSettings {
  mode: 'automatic' | 'manual' | 'disabled'
  scope: 'per-origin' | 'per-tab'
}

interface ZoomChange {
  tabId: number
  oldZoomFactor: number
  newZoomFactor: number
  zoomSettings: ZoomSettings
}

interface StorageArea {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>
  getKeys(): Promise<string[]>
  set(values: Record<string, unknown>): Promise<void>
  remove(keys: string | string[]): Promise<void>
}

interface ChromeAPI {
  runtime: {
    getURL(path: string): string
    sendMessage(message: unknown): Promise<unknown>
    onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: { url?: string; tab?: { id?: number } },
        ) => Promise<unknown> | undefined,
      ): void
    }
  }
  permissions: {
    request(permissions: { origins: string[] }): Promise<boolean>
    contains(permissions: { origins: string[] }): Promise<boolean>
    getAll(): Promise<{ origins?: string[] }>
    remove(permissions: { origins: string[] }): Promise<boolean>
  }
  scripting: {
    executeScript(options: {
      target: { tabId: number; frameIds: number[] } | { tabId: number; documentIds: string[] }
      func: (title: string | null, originalUrl: string | null) => boolean
      args: [string | null, string | null]
    }): Promise<Array<{ result?: boolean; documentId: string }>>
  }
  action: { onClicked: { addListener(callback: () => void): void } }
  tabs: {
    create(options: { url: string }): Promise<unknown>
    getCurrent(): Promise<{ id?: number } | undefined>
    getZoomSettings(tabId: number): Promise<ZoomSettings>
    setZoomSettings(tabId: number, settings: ZoomSettings): Promise<void>
    onRemoved: { addListener(callback: (tabId: number) => void): void }
    onZoomChange: {
      addListener(callback: (change: ZoomChange) => void): void
      removeListener(callback: (change: ZoomChange) => void): void
    }
  }
  storage: {
    onChanged: {
      addListener(callback: (changes: Record<string, unknown>, area: string) => void): void
      removeListener(callback: (changes: Record<string, unknown>, area: string) => void): void
    }
    local: StorageArea & {
      setAccessLevel(options: { accessLevel: 'TRUSTED_CONTEXTS' }): Promise<void>
    }
    session: StorageArea
  }
  mimeHandler?: {
    getStreamInfo(): Promise<StreamInfo>
    abortAndFallbackToNativeHandler(): Promise<void>
    getMimeHandlerOptions(type: string): Promise<{ enabled?: boolean }>
    setMimeHandlerOptions(type: string, options: { enabled: boolean }): Promise<void>
  }
}

export const chromeAPI = (globalThis as unknown as { chrome: ChromeAPI }).chrome
