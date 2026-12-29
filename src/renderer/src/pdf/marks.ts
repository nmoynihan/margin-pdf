import type { PDFPageView } from 'pdfjs-dist/web/pdf_viewer.mjs'
import {
  MAX_MARK_PAGES,
  MAX_MARK_QUOTE,
  MAX_MARK_RECTS,
  type MarkPage,
  type MarkRect,
} from '../../../shared/marks'
import type { ChatGPTExcerpt } from '../../../shared/chatgpt'

export interface MarkSelection {
  quote: string
  pages: MarkPage[]
}

function selectedRange(container: HTMLElement) {
  const selection = document.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  if (container.contains(range.commonAncestorContainer)) return { selection, range }
}

export function captureReadingExcerpt(container: HTMLElement): ChatGPTExcerpt | undefined {
  const selected = selectedRange(container)
  if (!selected) return
  const text = selected.selection.toString().trim()
  if (!text) return
  const pages = [...container.querySelectorAll('.page .textLayer')]
    .filter((layer) => selected.range.intersectsNode(layer))
    .map((layer) => layer.closest<HTMLElement>('.page')?.dataset.pageNumber)
    .filter(Boolean)
  if (pages.length)
    return {
      text,
      pages: pages.length === 1 ? pages[0]! : pages[0] + '–' + pages.at(-1),
    }
}

export function captureMarkedText(
  container: HTMLElement,
  pageView: (page: number) => PDFPageView | undefined,
): MarkSelection | undefined {
  const selected = selectedRange(container)
  if (!selected) return
  const { selection, range } = selected
  const quote = selection.toString().trim().slice(0, MAX_MARK_QUOTE)
  if (!quote) return
  const pages: MarkPage[] = []
  let count = 0
  const text = document.createRange()
  for (const layer of container.querySelectorAll('.page .textLayer')) {
    if (!range.intersectsNode(layer)) continue
    const page = Number(layer.closest<HTMLElement>('.page')?.dataset.pageNumber)
    const view = pageView(page)
    if (!view) continue
    const viewport = view.viewport
    const box = view.div.getBoundingClientRect()
    if (!box.width || !box.height) continue
    const [xMin, yMin, xMax, yMax] = viewport.viewBox
    const norm = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 1e6) / 1e6
    const toPdf = (x: number, y: number) =>
      viewport.convertToPdfPoint(
        ((x - box.left) * viewport.width) / box.width,
        ((y - box.top) * viewport.height) / box.height,
      )
    const rects: MarkRect[] = []
    const nodes = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      if (!range.intersectsNode(node)) continue
      text.selectNodeContents(node)
      if (node === range.startContainer) text.setStart(node, range.startOffset)
      if (node === range.endContainer) text.setEnd(node, range.endOffset)
      for (const rect of text.getClientRects()) {
        if (!rect.width || !rect.height) continue
        const [a, b] = toPdf(rect.left, rect.top)
        const [c, d] = toPdf(rect.right, rect.bottom)
        const left = norm((Math.min(a, c) - xMin) / (xMax - xMin))
        const right = norm((Math.max(a, c) - xMin) / (xMax - xMin))
        const bottom = norm((Math.min(b, d) - yMin) / (yMax - yMin))
        const top = norm((Math.max(b, d) - yMin) / (yMax - yMin))
        if (left >= right || bottom >= top) continue
        if (++count > MAX_MARK_RECTS || pages.length >= MAX_MARK_PAGES)
          throw new Error('Select a shorter passage to highlight it.')
        rects.push([left, bottom, right, top])
      }
    }
    if (rects.length) pages.push({ page, rects })
  }
  return pages.length ? { quote, pages } : undefined
}

export function toPageRect(box: number[], rect: MarkRect): MarkRect {
  const [left, bottom, right, top] = box
  return [
    left + rect[0] * (right - left),
    bottom + rect[1] * (top - bottom),
    left + rect[2] * (right - left),
    bottom + rect[3] * (top - bottom),
  ]
}

export function drawPageMarks(view: PDFPageView, rects: MarkRect[], hasNote: boolean) {
  view.div.querySelector(':scope > .pdf-marks')?.remove()
  if ((!rects.length && !hasNote) || !view.div.querySelector(':scope > .canvasWrapper')) return
  const layer = document.createElement('div')
  layer.className = 'pdf-marks'
  layer.setAttribute('aria-hidden', 'true')
  const { viewport } = view
  for (const rect of rects) {
    const [left, bottom, right, top] = toPageRect(viewport.viewBox, rect)
    const [x1, y1] = viewport.convertToViewportPoint(left, bottom)
    const [x2, y2] = viewport.convertToViewportPoint(right, top)
    const highlight = document.createElement('span')
    highlight.className = 'pdf-mark-highlight'
    Object.assign(highlight.style, {
      left: `${(Math.min(x1, x2) / viewport.width) * 100}%`,
      top: `${(Math.min(y1, y2) / viewport.height) * 100}%`,
      width: `${(Math.abs(x2 - x1) / viewport.width) * 100}%`,
      height: `${(Math.abs(y2 - y1) / viewport.height) * 100}%`,
    })
    layer.append(highlight)
  }
  if (hasNote) {
    const indicator = document.createElement('span')
    indicator.className = 'pdf-mark-note'
    layer.append(indicator)
  }
  view.div.append(layer)
}
