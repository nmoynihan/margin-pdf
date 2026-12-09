import { build } from 'esbuild'
import { build as viteBuild } from 'vite'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'

await viteBuild({ configFile: 'vite.chrome.config.ts' })
await build({
  entryPoints: ['extensions/chrome/src/background.ts'],
  bundle: true,
  platform: 'browser',
  target: 'chrome151',
  format: 'esm',
  outfile: 'extensions/chrome/dist/background.js',
  sourcemap: false,
})
const destination = 'extensions/chrome/dist'
for (const file of ['manifest.json', 'privacy.html'])
  await cp(`extensions/chrome/${file}`, `${destination}/${file}`)
await cp('LICENSE', `${destination}/LICENSE`)
await cp('src/renderer/public/sample.pdf', `${destination}/sample.pdf`)
await cp('src/renderer/public/THIRD_PARTY_NOTICES.txt', `${destination}/THIRD_PARTY_NOTICES.txt`)
await mkdir(`${destination}/pdfjs`, { recursive: true })
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'images'])
  await cp(`src/renderer/public/pdfjs/${folder}`, `${destination}/pdfjs/${folder}`, {
    recursive: true,
  })
await cp('node_modules/pdfjs-dist/LICENSE', `${destination}/pdfjs/LICENSE`)
await mkdir(`${destination}/icons`, { recursive: true })
const master = await loadImage('resources/branding/margin-pdf-icon-master.png')
for (const size of [16, 32, 48, 128]) {
  const canvas = createCanvas(size, size)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  context.drawImage(master, 0, 0, size, size)
  await writeFile(`${destination}/icons/${size}.png`, canvas.toBuffer('image/png'))
}
console.log(`Chrome extension built in ${destination}`)
