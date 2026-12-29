import type { PdfMark } from './marks'
import type { ChatGPTDesktop, ChatGPTQuestion, ChatGPTSession } from './chatgpt'

export type Theme = 'system' | 'light' | 'dark'
export const skinIds = ['classic', 'folio', 'studio', 'terminal', 'focus'] as const
export type Skin = (typeof skinIds)[number]
export type Orientation = 'horizontal' | 'vertical'

export const zoomPresets = [
  ['page-width', 'Fit width'],
  ['page-fit', 'Fit page'],
  ['auto', 'Automatic'],
  ['0.5', '50%'],
  ['0.75', '75%'],
  ['1', '100%'],
  ['1.25', '125%'],
  ['1.5', '150%'],
  ['2', '200%'],
  ['3', '300%'],
] as const
export type ZoomPreset = (typeof zoomPresets)[number][0]
export const defaultZoomPreset: ZoomPreset = 'page-width'

export function zoomPreset(value: unknown): ZoomPreset {
  return zoomPresets.find(([preset]) => preset === value)?.[0] ?? defaultZoomPreset
}

export interface WorkspaceLayout {
  controls: 'top' | 'left' | 'bottom'
  tabs: 'top' | 'bottom' | 'left' | 'right'
  sidebar: 'left' | 'right' | 'overlay'
  documentTools: 'top' | 'bottom'
  pageControls: 'top' | 'bottom'
}

export const defaultLayout = (): WorkspaceLayout => ({
  controls: 'top',
  tabs: 'top',
  sidebar: 'left',
  documentTools: 'top',
  pageControls: 'top',
})

export interface DocumentDescriptor {
  id: string
  name: string
  location: string
  size: number
  modified: number
  revision?: string
}

export interface DocumentPayload {
  bytes: Uint8Array
  markKey?: string
}

export interface DocumentChange {
  id: string
  descriptor?: DocumentDescriptor
  error?: string
}

export type WatchedDocument = Pick<DocumentDescriptor, 'id' | 'revision'>

export interface ReadingPosition {
  page: number
  left: number
  top: number
  zoom: string
  rotation: number
}

export interface PaneSnapshot {
  id: string
  position: ReadingPosition
}

export interface TabSnapshot {
  documentId: string
  panes: PaneSnapshot[]
  activePaneId: string
  orientation: Orientation
  ratio: number
}

export interface SessionSnapshot {
  version: 1
  tabs: TabSnapshot[]
  activeDocumentId: string | null
  theme: Theme
  skin: Skin
  layout: WorkspaceLayout
  defaultZoom: ZoomPreset
  sidebar: 'outline' | 'thumbnails' | null
  rememberedTabs: TabSnapshot[]
}

export interface BootstrapState {
  recent: DocumentDescriptor[]
  launchFiles: DocumentDescriptor[]
  session: SessionSnapshot
  systemDark: boolean
  platform: string
  safeMode: boolean
  compact: boolean
}

export interface IpcRequests {
  'chatgpt-menu': { args: []; result: boolean }
  'chatgpt-session': { args: []; result: ChatGPTSession }
  'chatgpt-connect': { args: []; result: ChatGPTSession }
  'chatgpt-cancel-connect': { args: []; result: void }
  'chatgpt-disconnect': { args: []; result: boolean }
  'chatgpt-ask': { args: [question: ChatGPTQuestion]; result: void }
  'chatgpt-stop': { args: [id: string]; result: void }
  bootstrap: { args: []; result: BootstrapState }
  'renderer-ready': { args: []; result: void }
  'choose-files': { args: []; result: DocumentDescriptor[] }
  'open-sample': { args: []; result: DocumentDescriptor[] }
  'open-dropped': { args: [paths: string[]]; result: DocumentDescriptor[] }
  reopen: { args: [id: string]; result: DocumentDescriptor }
  'read-document': { args: [id: string]; result: DocumentPayload }
  'list-marks': { args: [key: string]; result: PdfMark[] }
  'save-mark': { args: [key: string, mark: PdfMark]; result: void }
  'delete-mark': { args: [key: string, id: string]; result: void }
  'watch-documents': { args: [documents: WatchedDocument[]]; result: void }
  'save-session': { args: [snapshot: SessionSnapshot]; result: void }
  'ready-to-close': { args: [snapshot: SessionSnapshot]; result: void }
  'clear-recent': { args: [snapshot: SessionSnapshot]; result: void }
  'open-external': { args: [url: string]; result: void }
  print: { args: []; result: { success: boolean; reason?: string } }
  'toggle-fullscreen': { args: []; result: void }
  restart: { args: [safe: boolean]; result: void }
  'set-compact': { args: [compact: boolean]; result: void }
}

export interface DesktopEvents {
  'chatgpt-answer': { id: string; text: string }
  'files-opened': DocumentDescriptor[]
  'document-changed': DocumentChange
  'open-error': string
  'app-command': AppCommand
  'system-theme': boolean
  'prepare-close': undefined
  'compact-mode': boolean
}

export type AppCommand =
  | 'open'
  | 'options'
  | 'close-tab'
  | 'find'
  | 'find-next'
  | 'find-previous'
  | 'go-to-page'
  | 'next-page'
  | 'previous-page'
  | 'print'
  | 'zoom-in'
  | 'zoom-out'
  | 'fit-width'
  | 'fit-page'
  | 'actual-size'
  | 'rotate'
  | 'split'
  | 'next-tab'
  | 'previous-tab'
  | 'back'
  | 'forward'

export interface DesktopAPI {
  chatgpt: ChatGPTDesktop
  bootstrap(): Promise<BootstrapState>
  rendererReady(): Promise<void>
  restart(safe: boolean): Promise<void>
  setCompact(compact: boolean): Promise<void>
  onCompact(callback: (compact: boolean) => void): () => void
  chooseFiles(): Promise<DocumentDescriptor[]>
  openSample(): Promise<DocumentDescriptor[]>
  openDropped(files: File[]): Promise<DocumentDescriptor[]>
  reopen(id: string): Promise<DocumentDescriptor>
  readDocument(id: string): Promise<DocumentPayload>
  listMarks(key: string): Promise<PdfMark[]>
  saveMark(key: string, mark: PdfMark): Promise<void>
  deleteMark(key: string, id: string): Promise<void>
  watchDocuments(documents: WatchedDocument[]): Promise<void>
  onDocumentChanged(callback: (change: DocumentChange) => void): () => void
  saveSession(session: SessionSnapshot): Promise<void>
  clearRecent(session: SessionSnapshot): Promise<void>
  openExternal(url: string): Promise<void>
  print(): Promise<{ success: boolean; reason?: string }>
  toggleFullscreen(): Promise<void>
  onFiles(callback: (documents: DocumentDescriptor[]) => void): () => void
  onOpenError(callback: (message: string) => void): () => void
  onCommand(callback: (command: AppCommand) => void): () => void
  onSystemTheme(callback: (dark: boolean) => void): () => void
  onBeforeClose(callback: () => SessionSnapshot): () => void
}

export const initialPosition = (zoom: ZoomPreset = defaultZoomPreset): ReadingPosition => ({
  page: 1,
  left: 0,
  top: 0,
  zoom,
  rotation: 0,
})
export const emptySession = (): SessionSnapshot => ({
  version: 1,
  tabs: [],
  activeDocumentId: null,
  theme: 'system',
  skin: 'classic',
  layout: defaultLayout(),
  defaultZoom: defaultZoomPreset,
  sidebar: 'outline',
  rememberedTabs: [],
})
