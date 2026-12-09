import {
  emptySession,
  initialPosition,
  skinIds,
  defaultLayout,
  zoomPreset,
  type WorkspaceLayout,
  type SessionSnapshot,
  type ReadingPosition,
} from './types'
import { MAX_OPEN_DOCUMENTS } from './limits'

const finite = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128

export function sanitizeLayout(input: unknown): WorkspaceLayout {
  const defaults = defaultLayout()
  const value = (input && typeof input === 'object' ? input : {}) as Partial<WorkspaceLayout>
  return {
    controls: ['top', 'left', 'bottom'].includes(value.controls ?? '')
      ? value.controls!
      : defaults.controls,
    tabs: ['top', 'bottom', 'left', 'right'].includes(value.tabs ?? '')
      ? value.tabs!
      : defaults.tabs,
    sidebar: ['left', 'right', 'overlay'].includes(value.sidebar ?? '')
      ? value.sidebar!
      : defaults.sidebar,
    documentTools: ['top', 'bottom'].includes(value.documentTools ?? '')
      ? value.documentTools!
      : defaults.documentTools,
    pageControls: ['top', 'bottom'].includes(value.pageControls ?? '')
      ? value.pageControls!
      : defaults.pageControls,
  }
}

export function sanitizePosition(input: unknown): ReadingPosition {
  const p = (input ?? {}) as Partial<ReadingPosition>
  const zoom = p.zoom
  const scale = typeof zoom === 'string' && zoom.length <= 24 ? Number(zoom) : NaN
  return {
    page: Math.min(Number.MAX_SAFE_INTEGER, Math.max(1, Math.floor(finite(p.page, 1)))),
    left: finite(p.left, 0),
    top: finite(p.top, 0),
    zoom:
      typeof zoom === 'string' &&
      (['page-width', 'page-fit', 'auto'].includes(zoom) ||
        (zoom.length <= 24 && /^\d+(\.\d+)?$/.test(zoom) && scale >= 0.05 && scale <= 5))
        ? zoom
        : 'page-width',
    rotation: [0, 90, 180, 270].includes(p.rotation ?? -1) ? p.rotation! : 0,
  }
}

export function sanitizeSession(input: unknown): SessionSnapshot {
  if (!input || typeof input !== 'object' || (input as SessionSnapshot).version !== 1)
    return emptySession()
  const s = input as SessionSnapshot
  const defaultZoom = zoomPreset(s.defaultZoom)
  const sanitizeTabs = (input: unknown): SessionSnapshot['tabs'] =>
    (Array.isArray(input) ? (input as SessionSnapshot['tabs']) : [])
      .slice(0, MAX_OPEN_DOCUMENTS)
      .filter((t) => t && identifier(t.documentId))
      .map((t) => {
        const panes = (Array.isArray(t.panes) ? t.panes : [])
          .slice(0, 2)
          .filter((p) => p && identifier(p.id))
          .map((p) => ({ id: p.id, position: sanitizePosition(p.position) }))
        if (!panes.length) panes.push({ id: 'main', position: initialPosition(defaultZoom) })
        if (panes.length === 2 && panes[0].id === panes[1].id) panes[1].id += '-secondary'
        return {
          documentId: t.documentId,
          panes,
          activePaneId: panes.some((p) => p.id === t.activePaneId) ? t.activePaneId : panes[0].id,
          orientation:
            t.orientation === 'vertical' ? ('vertical' as const) : ('horizontal' as const),
          ratio: Math.min(0.8, Math.max(0.2, finite(t.ratio, 0.5))),
        }
      })
  const tabs = sanitizeTabs(s.tabs)
  return {
    version: 1,
    tabs: tabs.filter((t, i) => tabs.findIndex((other) => other.documentId === t.documentId) === i),
    activeDocumentId: tabs.some((tab) => tab.documentId === s.activeDocumentId)
      ? s.activeDocumentId
      : null,
    theme: ['system', 'light', 'dark'].includes(s.theme) ? s.theme : 'system',
    skin: skinIds.includes(s.skin) ? s.skin : 'classic',
    layout: sanitizeLayout(s.layout),
    defaultZoom,
    sidebar: s.sidebar === 'thumbnails' ? 'thumbnails' : s.sidebar === null ? null : 'outline',
    rememberedTabs: sanitizeTabs(s.rememberedTabs),
  }
}
