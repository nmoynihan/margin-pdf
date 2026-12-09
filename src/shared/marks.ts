// Rectangles use unrotated PDF coordinates, normalized to the page's view box.
export type MarkRect = [number, number, number, number]
export interface MarkPage {
  page: number
  rects: MarkRect[]
}

export interface PdfMark {
  id: string
  pages: MarkPage[]
  quote: string
  note: string
}

export const MAX_MARK_RECTS = 400
export const MAX_MARK_PAGES = 20
export const MAX_MARK_QUOTE = 1000
export const MAX_MARK_NOTE = 8000
export const MAX_MARKS_PER_DOCUMENT = 1000
export const isMarkKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
export const isMarkId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)

export function isPdfMark(input: unknown): input is PdfMark {
  if (!input || typeof input !== 'object') return false
  const { id, pages, quote, note } = input as Partial<PdfMark>
  if (
    !isMarkId(id) ||
    typeof quote !== 'string' ||
    quote.length > MAX_MARK_QUOTE ||
    typeof note !== 'string' ||
    note.length > MAX_MARK_NOTE ||
    !Array.isArray(pages) ||
    pages.length === 0 ||
    pages.length > MAX_MARK_PAGES
  )
    return false
  let rectCount = 0
  const valid = Array.from(pages).every((entry, index) => {
    if (
      !entry ||
      !Number.isSafeInteger(entry.page) ||
      entry.page <= (pages[index - 1]?.page ?? 0) ||
      !Array.isArray(entry.rects)
    )
      return false
    rectCount += entry.rects.length
    return (
      rectCount <= MAX_MARK_RECTS &&
      entry.rects.every(
        (rect) =>
          Array.isArray(rect) &&
          rect.length === 4 &&
          rect.every((value) => Number.isFinite(value) && value >= 0 && value <= 1) &&
          rect[0] < rect[2] &&
          rect[1] < rect[3],
      )
    )
  })
  return valid && (rectCount > 0 || (pages.length === 1 && Boolean(note.trim())))
}

export function cleanPdfMark({ id, pages, quote, note }: PdfMark): PdfMark {
  return {
    id,
    pages: pages.map(({ page, rects }) => ({
      page,
      rects: rects.map(([left, bottom, right, top]) => [left, bottom, right, top]),
    })),
    quote,
    note,
  }
}
