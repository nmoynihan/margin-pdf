import type { ReadingPosition, PaneSnapshot } from '../../../shared/types'

function samePosition(a: ReadingPosition, b: ReadingPosition) {
  return (
    a.page === b.page &&
    Math.abs(a.top - b.top) < 2 &&
    Math.abs(a.left - b.left) < 2 &&
    a.zoom === b.zoom &&
    a.rotation === b.rotation
  )
}

interface HistoryEntry {
  position: ReadingPosition
  link: boolean
}

export class NavigationHistory {
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []
  get canGoBack() {
    return this.past.length > 0
  }
  get canGoForward() {
    return this.future.length > 0
  }
  get linkOrigin() {
    const entry = this.past.at(-1)
    return entry?.link ? entry.position : undefined
  }
  checkpoint(position: ReadingPosition, link = false) {
    const previous = this.past.at(-1)
    const entry = { position: { ...position }, link }
    if (previous && samePosition(previous.position, position))
      this.past[this.past.length - 1] = entry
    else this.past.push(entry)
    if (this.past.length > 100) this.past.shift()
    this.future = []
  }
  back(current: ReadingPosition) {
    const target = this.past.pop()
    if (target) this.future.push({ position: { ...current }, link: target.link })
    return target?.position
  }
  forward(current: ReadingPosition) {
    const target = this.future.pop()
    if (target) this.past.push({ position: { ...current }, link: target.link })
    return target?.position
  }
}

export function oppositePane(
  panes: PaneSnapshot[],
  sourceId: string,
  newId: string,
): { panes: PaneSnapshot[]; targetId: string } {
  const source = panes.find((pane) => pane.id === sourceId)
  if (!source) throw new Error('Source pane is no longer open.')
  const other = panes.find((pane) => pane.id !== sourceId)
  if (other) return { panes, targetId: other.id }
  return { panes: [...panes, { id: newId, position: { ...source.position } }], targetId: newId }
}

export function placePreview(
  anchor: { left: number; right: number; top: number; bottom: number },
  viewport: { width: number; height: number },
  pointer?: { x: number; y: number },
) {
  const margin = 12
  const gap = 10
  const right = Math.max(margin, viewport.width - margin)
  const bottom = Math.max(margin, viewport.height - margin)
  const width = Math.min(560, right - margin)
  const height = Math.min(430, bottom - margin)
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

  const placements = (rect: typeof anchor) => {
    const left = clamp(rect.left, margin, right - width)
    const top = clamp(rect.top, margin, bottom - height)
    const below = clamp(rect.bottom + gap, margin, bottom)
    const above = clamp(rect.top - gap - height, margin, bottom - height)
    const after = clamp(rect.right + gap, margin, right)
    const before = clamp(rect.left - gap - width, margin, right - width)
    return [
      { left, top: below, width, height: Math.min(height, bottom - below) },
      { left, top: above, width, height: clamp(rect.top - gap - above, 0, height) },
      { left: after, top, width: Math.min(width, right - after), height },
      { left: before, top, width: clamp(rect.left - gap - before, 0, width), height },
    ].sort((a, b) => b.width * b.height - a.width * a.height)
  }

  const besideLink = placements(anchor).find(
    (box) =>
      box.width >= Math.min(240, width) &&
      box.height >= Math.min(120, height) &&
      (!pointer ||
        pointer.x <= box.left - gap ||
        pointer.x >= box.left + box.width + gap ||
        pointer.y <= box.top - gap ||
        pointer.y >= box.top + box.height + gap),
  )
  if (besideLink) return besideLink

  // Large annotations can span most of the viewport. Keep their hovered area clear.
  const { x, y } = pointer ?? {
    x: (anchor.left + anchor.right) / 2,
    y: (anchor.top + anchor.bottom) / 2,
  }
  return placements({ left: x, right: x, top: y, bottom: y })[0]
}
