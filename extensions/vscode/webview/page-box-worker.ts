import { PDFDocument } from 'pdf-lib'

onmessage = async ({ data }: MessageEvent<Uint8Array>) => {
  try {
    const pdf = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false })
    const boxes = pdf.getPages().map((page) => {
      const { x, y, width, height } = page.getMediaBox()
      const box = [x, y, x + width, y + height]
      return width > 0 && height > 0 && box.every(Number.isFinite) ? box : null
    })
    postMessage(boxes)
  } catch {
    postMessage(null)
  }
}
