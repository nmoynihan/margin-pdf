import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, mkdir, writeFile, copyFile, cp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PDFDocument } from 'pdf-lib'

const directory = resolve('extensions/chrome/dist')
const temporary = await mkdtemp(join(tmpdir(), 'margin-chrome-test-'))
const profile = join(temporary, 'profile')
const testExtension = join(temporary, 'extension')
const results = resolve('test-results/chrome')
await mkdir(results, { recursive: true })
const paper = await readFile('tests/fixtures/paper.pdf')
const password = await readFile('tests/fixtures/password.pdf')
const requests = []
const errors = []
let singleUseRequests = 0
const server = createServer((request, response) => {
  requests.push({ url: request.url, method: request.method })
  if (request.url === '/post') {
    response.setHeader('content-type', 'text/html')
    response.end(
      '<form method="post" action="/post-document"><button>Read posted PDF</button></form>',
    )
    return
  }
  if (request.url === '/embed') {
    response.setHeader('content-type', 'text/html')
    response.end(
      '<title>Embedded PDF host</title><iframe title="Embedded PDF" src="/embedded-document" style="width:100%;height:700px"></iframe>',
    )
    return
  }
  if (request.url === '/single-use' && ++singleUseRequests > 1) {
    response.writeHead(410)
    response.end('Expired')
    return
  }
  if (request.url === '/post-document' && request.method !== 'POST') {
    response.writeHead(405)
    response.end('POST required')
    return
  }
  response.setHeader('content-type', 'application/pdf')
  response.end(
    request.url === '/password'
      ? password
      : request.url === '/invalid'
        ? Buffer.from('not a PDF')
        : paper,
  )
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
const executablePath =
  process.env.MARGIN_CHROME_EXECUTABLE ||
  (existsSync('/usr/sbin/chromium') ? '/usr/sbin/chromium' : undefined)
let context
try {
  // Pre-grant only the local fixture host in an isolated profile. Headless Chrome
  // cannot accept its native optional-permission prompt. An extension upgrade
  // from required to optional access preserves the grant; the actual test run
  // uses the original, unmodified manifest and exercises the real permissions API.
  await cp(directory, testExtension, { recursive: true })
  const manifestPath = join(testExtension, 'manifest.json')
  const originalManifest = await readFile(manifestPath, 'utf8')
  await writeFile(
    manifestPath,
    JSON.stringify({
      ...JSON.parse(originalManifest),
      host_permissions: ['http://127.0.0.1/*', 'https://127.0.0.1/*'],
    }),
  )
  const args = [
    `--disable-extensions-except=${testExtension}`,
    `--load-extension=${testExtension}`,
    '--no-sandbox',
  ]
  context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args,
  })
  const bootstrapWorker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  assert(
    await bootstrapWorker.evaluate(() =>
      chrome.permissions.contains({ origins: ['http://127.0.0.1/*', 'https://127.0.0.1/*'] }),
    ),
  )
  await context.close()
  context = undefined
  await writeFile(manifestPath, originalManifest)
  context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
    args,
  })
  const version = context.browser()?.version()
  assert(
    Number(version?.split('.')[0]) >= 151,
    `Chrome 151+ is required; found ${version}. Set MARGIN_CHROME_EXECUTABLE.`,
  )
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const extensionOrigin = new URL(worker.url()).origin
  const extensionId = worker.url().split('/')[2]
  const base = `chrome-extension://${extensionId}`
  assert(
    await worker.evaluate(() => !!chrome.mimeHandler),
    'Public PDF MIME-handler API is unavailable.',
  )
  const newPage = async () => {
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        !message.text().includes('Invalid PDF') &&
        !(
          message.text().includes('/csp-check') &&
          message.text().includes('Content Security Policy')
        )
      )
        errors.push(message.text())
    })
    return page
  }
  const readerFrame = async (page) => {
    await expect
      .poll(() => page.frames().some((frame) => frame.url().includes(`${extensionId}/viewer.html`)))
      .toBe(true)
    return page.frames().find((frame) => frame.url().includes(`${extensionId}/viewer.html`))
  }
  const visiblePdf = async (reader) => {
    await expect(reader.locator('.reader-pane canvas').first()).toBeVisible({ timeout: 20_000 })
    await expect(reader.locator('.document-title')).toContainText('Sample paper on PDF navigation')
  }
  const pdfScale = (pane) =>
    pane
      .locator('.pdfViewer')
      .evaluate((element) =>
        parseFloat(getComputedStyle(element).getPropertyValue('--scale-factor')),
      )
  const ctrlWheel = async (page, pane, deltaY) => {
    await pane.locator('.pdf-container').hover({ position: { x: 60, y: 40 } })
    await page.keyboard.down('Control')
    try {
      await page.mouse.wheel(0, deltaY)
    } finally {
      await page.keyboard.up('Control')
    }
  }
  const action = async (reader, name) => {
    const button = reader.getByRole('button', { name, exact: true })
    if (!(await button.isVisible()))
      await reader.getByLabel('More reader actions', { exact: true }).click()
    await button.click()
  }
  const settings = async (reader) => {
    await reader.getByRole('button', { name: 'Reader settings', exact: true }).click()
    return reader.getByRole('dialog', { name: 'Reader settings' })
  }

  const welcome = await newPage()
  await welcome.goto(`${base}/welcome.html`)
  await expect(welcome.getByRole('button', { name: 'Open a PDF', exact: true })).toBeEnabled()
  await welcome.screenshot({ path: join(results, 'store-welcome.png') })
  await welcome.getByRole('button', { name: 'Open sample PDF' }).click()
  await visiblePdf(welcome)
  await expect
    .poll(() =>
      welcome.evaluate(async () =>
        chrome.tabs.getZoomSettings((await chrome.tabs.getCurrent()).id),
      ),
    )
    .toMatchObject({ mode: 'manual', scope: 'per-tab' })
  console.log('PASS: offline bundled sample and welcome screen')

  const pdf = await newPage()
  await pdf.goto(`${origin}/document`)
  const reader = await readerFrame(pdf)
  const resizeReader = async (width) => {
    await pdf.setViewportSize({ width, height: 800 })
    await expect.poll(() => reader.evaluate(() => innerWidth)).toBe(width)
    await expect(reader.locator('.split-area')).toHaveClass(width < 620 ? /vertical/ : /horizontal/)
    await reader.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  }
  await visiblePdf(reader)
  const originalTabTitle = await pdf.title()
  assert.equal(
    await worker.evaluate(
      async () =>
        (await chrome.storage.local.get('preferences')).preferences?.titleMode ?? 'website',
    ),
    'website',
  )
  await expect(reader.locator('.pane-label')).toHaveCount(0)
  await expect(reader.getByRole('button', { name: /Reload PDF/ })).toHaveCount(0)
  assert.equal(pdf.url(), `${origin}/document`)
  assert.equal(requests.filter((request) => request.url === '/document').length, 1)
  const link = reader.locator('.reader-pane .page[data-page-number="1"] .linkAnnotation a').first()
  await link.hover()
  await expect(reader.getByRole('dialog', { name: 'Link preview' })).toBeVisible()
  await expect(reader.locator('.preview-page')).toHaveText('Page 4')
  await expect(reader.locator('.preview-page-host canvas')).toBeVisible()
  await reader.getByRole('button', { name: 'Open here', exact: true }).click()
  await expect(reader.getByRole('textbox', { name: 'Page number' })).toHaveValue('4')
  await reader.getByRole('button', { name: 'Return to link origin' }).click()
  await expect(reader.getByRole('textbox', { name: 'Page number' })).toHaveValue('1')
  await link.click({ modifiers: ['Control'] })
  await expect(reader.locator('.reader-pane')).toHaveCount(2)
  await reader.locator('.reader-pane').nth(1).locator('.pdf-container').focus()
  await expect(reader.getByRole('textbox', { name: 'Page number' })).toHaveValue('4')
  await reader.locator('.reader-pane').first().locator('.pdf-container').focus()
  await expect(reader.getByRole('textbox', { name: 'Page number' })).toHaveValue('1')
  const tabId = await reader.evaluate(async () => (await chrome.mimeHandler.getStreamInfo()).tabId)
  await expect
    .poll(() => worker.evaluate((id) => chrome.tabs.getZoomSettings(id), tabId))
    .toMatchObject({ mode: 'manual', scope: 'per-tab' })
  const panes = reader.locator('.reader-pane')
  const scale = (index) => pdfScale(panes.nth(index))
  const originalScales = await Promise.all([scale(0), scale(1)])
  const uiMetrics = () =>
    reader.evaluate(() => ({
      dpr: devicePixelRatio,
      header: document.querySelector('.browser-header').getBoundingClientRect().height,
      button: document.querySelector('.browser-header .icon-button').getBoundingClientRect().width,
    }))
  const originalUi = await uiMetrics()
  const keyboardZoom = async (target, key, factor, index) => {
    const before = await scale(index)
    await target.press(key)
    await expect.poll(() => scale(index)).toBeCloseTo(before * factor, 3)
    assert.deepEqual(await uiMetrics(), originalUi)
  }
  const firstPane = panes.first().locator('.pdf-container')
  await keyboardZoom(firstPane, 'Control+=', 1.2, 0)
  await keyboardZoom(firstPane, 'Control+-', 1 / 1.2, 0)
  await keyboardZoom(firstPane, 'Control+Shift+Equal', 1.2, 0)
  await keyboardZoom(firstPane, 'Control+NumpadSubtract', 1 / 1.2, 0)
  await panes.nth(1).locator('.pdf-container').focus()
  const pageNumber = reader.getByRole('textbox', { name: 'Page number' })
  await keyboardZoom(pageNumber, 'Control+NumpadAdd', 1.2, 1)
  await keyboardZoom(pageNumber, 'Control+-', 1 / 1.2, 1)
  assert(Math.abs((await scale(0)) - originalScales[0]) < 0.001)

  // Exercise Chrome's native zoom event path independently of DOM key delivery
  // (the same path used by browser accelerators and the browser zoom menu).
  let previousBrowserZoom = await worker.evaluate((id) => chrome.tabs.getZoom(id), tabId)
  for (const next of [1.5, 1.25, 1]) {
    const before = await scale(1)
    await worker.evaluate(({ id, zoom }) => chrome.tabs.setZoom(id, zoom), {
      id: tabId,
      zoom: next,
    })
    await expect.poll(() => scale(1)).toBeCloseTo((before * next) / previousBrowserZoom, 3)
    assert(Math.abs((await scale(0)) - originalScales[0]) < 0.001)
    assert.deepEqual(await uiMetrics(), originalUi)
    previousBrowserZoom = next
  }
  await reader.getByRole('button', { name: 'Find in paper', exact: true }).click()
  const zoomSearch = reader.locator('.active-pane .find-bar input').first()
  await keyboardZoom(zoomSearch, 'Control+=', 1.2, 1)
  await keyboardZoom(zoomSearch, 'Control+-', 1 / 1.2, 1)
  await reader.locator('.active-pane').getByRole('button', { name: 'Close search' }).click()
  await firstPane.focus()
  console.log(
    'PASS: keyboard and native Chrome zoom affect only the active PDF pane; UI stays fixed',
  )
  const tabZoom = (id) => worker.evaluate((id) => chrome.tabs.getZoom(id), id)
  const browserZoomBeforeWheel = await tabZoom(tabId)
  const beforeWheel = await scale(1)
  await ctrlWheel(pdf, panes.nth(1), -100)
  await expect.poll(() => scale(1)).toBeCloseTo(beforeWheel * 1.2, 3)
  await expect(panes.nth(1)).toHaveClass(/active-pane/)
  assert.equal(await tabZoom(tabId), browserZoomBeforeWheel)
  assert(Math.abs((await scale(0)) - originalScales[0]) < 0.001)
  assert.deepEqual(await uiMetrics(), originalUi)
  await ctrlWheel(pdf, panes.nth(1), 100)
  await expect.poll(() => scale(1)).toBeCloseTo(beforeWheel, 3)
  assert.equal(await tabZoom(tabId), browserZoomBeforeWheel)
  await firstPane.focus()
  console.log('PASS: Ctrl+wheel zooms the hovered PDF pane without browser zoom')
  await expect(
    reader.locator('.browser-main .document-toolbar, .browser-main .pane-toolbar'),
  ).toHaveCount(0)
  await expect(
    reader.locator('.browser-header').getByRole('button', { name: 'Open PDF', exact: true }),
  ).toHaveCount(0)
  for (const width of [1440, 1280, 1100, 1024, 1000, 800, 420, 360]) {
    await resizeReader(width)
    const header = await reader.locator('.browser-header').boundingBox()
    assert(header.height <= 44, `Header must remain one row at ${width}px`)
    const clipped = await reader.locator('.browser-header').evaluate((header) => {
      const bounds = header.getBoundingClientRect()
      return [...header.querySelectorAll('button,input,select,summary')]
        .filter((control) => {
          if (control.closest('.reader-overflow-content')) return false
          const box = control.getBoundingClientRect()
          return (
            box.width &&
            box.height &&
            (box.left < bounds.left ||
              box.right > bounds.right + 1 ||
              box.bottom > bounds.bottom + 1)
          )
        })
        .map((control) => control.getAttribute('aria-label'))
    })
    assert.deepEqual(clipped, [], `Header controls must fit at ${width}px`)
    if (width > 1000) {
      const title = reader.locator('.browser-header .document-title')
      await expect(title).toBeVisible()
      await expect(title).toHaveAttribute('title', /Sample paper on PDF navigation/)
      const titleBox = await title.boundingBox()
      assert(titleBox.y >= header.y && titleBox.y + titleBox.height <= header.y + header.height)
    } else await expect(reader.locator('.browser-header .document-heading')).toBeHidden()
  }
  await resizeReader(1280)
  console.log(
    'PASS: one compact toolbar, centred document title, active-pane controls and responsive layout',
  )
  await expect
    .poll(() =>
      reader
        .locator('.reader-pane canvas')
        .first()
        .evaluate((canvas) => canvas.width / canvas.getBoundingClientRect().width),
    )
    .toBeGreaterThanOrEqual(0.99)
  await pdf.screenshot({ path: join(results, 'store-reader.png') })
  await reader.getByRole('button', { name: 'Find in paper', exact: true }).click()
  const search = reader.locator('.active-pane .find-bar input').first()
  await search.fill('reference')
  await search.press('Enter')
  await expect(reader.locator('.active-pane .find-bar')).toContainText(/\d+ \/ \d+/)
  for (const width of [1280, 800, 420, 360]) {
    await resizeReader(width)
    await expect
      .poll(
        () =>
          reader.locator('.reader-pane').evaluateAll((panes) =>
            panes.every((pane) => {
              const box = pane.getBoundingClientRect()
              const find = pane.querySelector('.find-bar').getBoundingClientRect()
              return find.width <= box.width / 2 + 1 && Math.abs(find.right - box.right) <= 1
            }),
          ),
        `Search must align right and use at most half a pane at ${width}px`,
      )
      .toBe(true)
  }
  await resizeReader(1280)
  await pdf.screenshot({ path: join(results, 'search-right-aligned.png') })
  await reader.locator('.active-pane').getByRole('button', { name: 'Close search' }).click()
  console.log(
    'PASS: native MIME handler, unchanged URL, single fetch, preview, split panes and search',
  )

  const downloading = pdf.waitForEvent('download')
  await reader.getByRole('button', { name: 'Download PDF' }).click()
  const download = await downloading
  assert.deepEqual(await readFile(await download.path()), paper)
  console.log('PASS: download preserves original PDF bytes')

  const printPromise = pdf.waitForEvent('console', {
    predicate: (message) => message.text() === 'MARGIN_PRINT_READY',
  })
  await reader.evaluate(() => {
    window.print = () => {
      const pages = [...document.querySelectorAll('#print-pages .printed-page')]
      if (pages.length !== 5 || pages.some((page) => !page.querySelector('img')?.complete))
        throw new Error('Print pages were not fully prepared.')
      console.log('MARGIN_PRINT_READY')
    }
  })
  await action(reader, 'Print paper')
  await printPromise
  await expect(reader.locator('#print-pages')).toHaveCount(0)
  await expect(reader.getByRole('button', { name: 'Print paper', exact: true })).toBeFocused()
  console.log('PASS: complete print preparation and cleanup')

  const manyPages = await PDFDocument.create()
  for (let number = 1; number <= 301; number++) {
    const sheet = manyPages.addPage([144, 144])
    sheet.drawText(`Page ${number}`, { x: 10, y: 72, size: 12 })
  }
  const printingMany = await newPage()
  await printingMany.goto(`${base}/welcome.html`)
  await expect(printingMany.getByRole('button', { name: 'Open a PDF', exact: true })).toBeEnabled()
  await printingMany.getByLabel('Choose PDF file').setInputFiles({
    name: '301-pages.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await manyPages.save()),
  })
  await expect(printingMany.locator('.reader-pane canvas').first()).toBeVisible()
  const allPrinted = printingMany.waitForEvent('console', {
    predicate: (message) => message.text() === 'MARGIN_MANY_PRINT_READY',
    timeout: 60_000,
  })
  await printingMany.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      if (this.closest('#print-pages')) throw new Error('Print requested eager image decoding')
      return decode.call(this)
    }
    window.print = () => {
      const pages = [...document.querySelectorAll('#print-pages .printed-page')]
      if (pages.length !== 301 || pages.some((page) => !page.querySelector('img')?.complete))
        throw new Error('Long print job did not prepare every page.')
      console.log('MARGIN_MANY_PRINT_READY')
    }
  })
  await action(printingMany, 'Print paper')
  await allPrinted
  await expect(printingMany.locator('#print-pages')).toHaveCount(0)
  await printingMany.close()
  console.log('PASS: all 301 pages print without a page-count cutoff or eager image decoding')

  assert.deepEqual(Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))), [])
  const dialog = await settings(reader)
  await dialog.getByRole('combobox', { name: 'Colour theme' }).selectOption('dark')
  await dialog.getByRole('combobox', { name: 'Skin' }).selectOption('folio')
  await dialog.getByRole('checkbox', { name: 'Remember reading positions on this device' }).check()
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  const activePage = reader.getByRole('textbox', { name: 'Page number' })
  await activePage.fill('3')
  await activePage.press('Enter')
  await expect
    .poll(
      async () =>
        Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).filter((key) =>
          key.startsWith('position:'),
        ).length,
    )
    .toBe(1)
  const saved = await worker.evaluate(() => chrome.storage.local.get(null))
  assert(!JSON.stringify(saved).includes(origin))
  const reopened = await newPage()
  await reopened.goto(`${origin}/another-document`)
  const again = await readerFrame(reopened)
  await visiblePdf(again)
  await expect(again.locator('.reader-pane')).toHaveCount(2)
  await expect(again.getByRole('textbox', { name: 'Page number' })).toHaveValue('3')
  await expect(again.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(again.locator('html')).toHaveAttribute('data-skin', 'folio')
  const againSettings = await settings(again)
  await againSettings
    .getByRole('checkbox', { name: 'Remember reading positions on this device' })
    .uncheck()
  await expect
    .poll(
      async () =>
        Object.keys(await worker.evaluate(() => chrome.storage.local.get(null))).filter((key) =>
          key.startsWith('position:'),
        ).length,
    )
    .toBe(0)
  await againSettings.getByRole('button', { name: 'Done', exact: true }).click()
  console.log('PASS: preferences, opt-in content-based position restore and history deletion')

  assert.equal(await pdf.title(), originalTabTitle, 'PDF titles must be opt-in')
  const titleSettings = await settings(reader)
  await expect(titleSettings.getByRole('link', { name: 'GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/nmoynihan/margin-pdf',
  )
  const titleMode = titleSettings.getByLabel('Chrome tab title', { exact: true })
  await expect(titleMode).toHaveValue('website')
  await titleMode.selectOption('domains')
  await expect(titleSettings.getByLabel('Title domains')).toHaveValue('arxiv.org')
  await titleSettings.getByLabel('Title domains').fill('127.0.0.1')
  await titleSettings.getByRole('button', { name: 'Apply title settings' }).click()
  await expect(titleSettings.getByRole('status')).toContainText('Tab title settings saved.')
  await expect.poll(() => pdf.title()).toBe('Sample paper on PDF navigation')
  assert.equal(
    await reader.evaluate(
      (url) =>
        fetch(url).then(
          () => true,
          () => false,
        ),
      `${origin}/csp-check`,
    ),
    false,
    'The reader cannot fetch a website even with the optional tab-title grant',
  )
  assert(!requests.some((request) => request.url === '/csp-check'))
  assert.equal(pdf.url(), `${origin}/document`)
  const titlePrefs = await worker.evaluate(
    async () => (await chrome.storage.local.get('preferences')).preferences,
  )
  await worker.evaluate((preferences) => chrome.storage.local.set({ preferences }), {
    ...titlePrefs,
    titleDomains: ['arxiv.org'],
  })
  await expect.poll(() => pdf.title()).toBe(originalTabTitle)
  await worker.evaluate((preferences) => chrome.storage.local.set({ preferences }), titlePrefs)
  await expect.poll(() => pdf.title()).toBe('Sample paper on PDF navigation')
  await titleMode.selectOption('website')
  await titleSettings.getByRole('button', { name: 'Apply title settings' }).click()
  await expect.poll(() => pdf.title()).toBe(originalTabTitle)
  await expect
    .poll(() =>
      worker.evaluate(() => chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })),
    )
    .toBe(false)
  await titleSettings.getByRole('button', { name: 'Done', exact: true }).click()
  assert.deepEqual(
    await welcome.evaluate(
      (originalUrl) =>
        chrome.runtime.sendMessage({
          type: 'pdf-tab-title',
          title: 'Not a PDF title',
          originalUrl,
        }),
      `${origin}/document`,
    ),
    { changed: false },
  )
  console.log(
    'PASS: opt-in PDF titles, domain restrictions, original-title restoration and site-access revocation',
  )

  const posted = await newPage()
  await posted.goto(`${origin}/post`)
  await posted.getByRole('button', { name: 'Read posted PDF' }).click()
  await visiblePdf(await readerFrame(posted))
  assert.deepEqual(
    requests.filter((request) => request.url === '/post-document').map((request) => request.method),
    ['POST'],
  )
  const single = await newPage()
  await single.goto(`${origin}/single-use`)
  await visiblePdf(await readerFrame(single))
  assert.equal(singleUseRequests, 1)
  console.log('PASS: POST responses and single-use URLs require no second request')

  const embedded = await newPage()
  await embedded.goto(`${origin}/embed`)
  const embeddedReader = await readerFrame(embedded)
  await visiblePdf(embeddedReader)
  await expect.poll(() => embedded.title()).toBe('Embedded PDF host')
  const embeddedTabId = await embeddedReader.evaluate(
    async () => (await chrome.mimeHandler.getStreamInfo()).tabId,
  )
  assert.equal(
    (await worker.evaluate((id) => chrome.tabs.getZoomSettings(id), embeddedTabId)).mode,
    'automatic',
    'Embedded PDFs must preserve browser zoom for the host page',
  )
  const embeddedPane = embeddedReader.locator('.reader-pane').first()
  const embeddedScale = await pdfScale(embeddedPane)
  const hostZoom = await tabZoom(embeddedTabId)
  await ctrlWheel(embedded, embeddedPane, -100)
  await expect.poll(() => pdfScale(embeddedPane)).toBeCloseTo(embeddedScale * 1.2, 3)
  assert.equal(await tabZoom(embeddedTabId), hostZoom)
  const local = await newPage()
  await local.goto(pathToFileURL(resolve('tests/fixtures/paper.pdf')).href)
  await visiblePdf(await readerFrame(local))
  console.log('PASS: embedded documents and file:// PDFs without site-access permissions')

  const hash = await newPage()
  await hash.goto(`${origin}/fragment#page=3`)
  const hashReader = await readerFrame(hash)
  await visiblePdf(hashReader)
  await expect(hashReader.getByRole('textbox', { name: 'Page number' })).toHaveValue('3')
  const hashTabId = await hashReader.evaluate(
    async () => (await chrome.mimeHandler.getStreamInfo()).tabId,
  )
  await expect
    .poll(() => worker.evaluate((id) => chrome.tabs.getZoomSettings(id), hashTabId))
    .toMatchObject({ mode: 'manual', scope: 'per-tab' })
  await hash.goto(`${origin}/post`)
  await expect(hash.getByRole('button', { name: 'Read posted PDF' })).toBeVisible()
  assert.equal(
    (await worker.evaluate((id) => chrome.tabs.getZoomSettings(id), hashTabId)).mode,
    'automatic',
    'PDF zoom settings must reset when navigating to an ordinary web page',
  )
  const upload = await newPage()
  await upload.goto(`${base}/welcome.html`)
  await upload.getByLabel('Choose PDF file').setInputFiles('tests/fixtures/paper.pdf')
  await visiblePdf(upload)
  const dropped = await newPage()
  await dropped.goto(`${base}/welcome.html`)
  await expect(dropped.getByRole('button', { name: 'Open a PDF', exact: true })).toBeEnabled()
  const transfer = await dropped.evaluateHandle((bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], 'dropped.pdf', { type: 'application/pdf' }))
    return data
  }, Array.from(paper))
  await dropped.locator('.browser-reader').dispatchEvent('drop', { dataTransfer: transfer })
  await visiblePdf(dropped)
  await transfer.dispose()
  await dropped.setViewportSize({ width: 420, height: 700 })
  await expect
    .poll(() => dropped.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
  console.log('PASS: page fragments, file picker, drag-and-drop and narrow layout')

  // Closing a failed local PDF returns the welcome page to normal browser zoom;
  // opening another PDF must install the handler again without duplicate events.
  await upload.getByLabel('Choose PDF file').setInputFiles({
    name: 'invalid.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not a PDF'),
  })
  await expect(upload.getByRole('button', { name: 'Try again', exact: true })).toBeVisible()
  await upload.getByRole('button', { name: 'Close tab', exact: true }).click()
  await expect(upload.getByRole('button', { name: 'Open a PDF', exact: true })).toBeVisible()
  await expect
    .poll(() =>
      upload.evaluate(async () => chrome.tabs.getZoomSettings((await chrome.tabs.getCurrent()).id)),
    )
    .toMatchObject({ mode: 'automatic', scope: 'per-origin' })
  await upload.getByRole('button', { name: 'Open sample PDF' }).click()
  await visiblePdf(upload)
  await expect
    .poll(() =>
      upload.evaluate(async () => chrome.tabs.getZoomSettings((await chrome.tabs.getCurrent()).id)),
    )
    .toMatchObject({ mode: 'manual', scope: 'per-tab' })
  console.log('PASS: PDF zoom restores normal browser settings on close and navigation')

  const locked = await newPage()
  await locked.goto(`${origin}/password`)
  const lockedReader = await readerFrame(locked)
  await lockedReader.getByLabel('PDF password', { exact: true }).fill('read')
  await lockedReader.getByRole('button', { name: 'Unlock paper', exact: true }).click()
  await expect(lockedReader.locator('.reader-pane canvas').first()).toBeVisible()
  const invalid = await newPage()
  await invalid.goto(`${origin}/invalid`)
  const invalidReader = await readerFrame(invalid)
  await expect(invalidReader.getByRole('button', { name: 'Try again', exact: true })).toBeVisible()
  await invalidReader.getByRole('button', { name: 'Chrome viewer', exact: true }).click()
  await expect
    .poll(() =>
      invalid.frames().some((frame) => frame.url().includes(`${extensionId}/viewer.html`)),
    )
    .toBe(false)
  console.log('PASS: password-protected PDFs, invalid input and native fallback')

  const offSettings = await settings(again)
  const handling = offSettings.getByRole('checkbox', { name: 'Open PDFs in Margin PDF' })
  await expect(handling).toBeChecked()
  await handling.uncheck()
  await expect
    .poll(() =>
      worker.evaluate(
        async () => (await chrome.mimeHandler.getMimeHandlerOptions('application/pdf')).enabled,
      ),
    )
    .toBe(false)
  const native = await newPage()
  await native.goto(`${origin}/handling-disabled`)
  await expect
    .poll(() => native.frames().some((frame) => frame.url().includes('/index.html')))
    .toBe(true)
  assert(!native.frames().some((frame) => frame.url().includes(extensionId)))
  await handling.check()
  await expect
    .poll(() =>
      worker.evaluate(
        async () => (await chrome.mimeHandler.getMimeHandlerOptions('application/pdf')).enabled,
      ),
    )
    .toBe(true)
  console.log('PASS: automatic PDF handling can be disabled and re-enabled')

  const zoomSettings = await settings(upload)
  await zoomSettings.getByRole('combobox', { name: 'Default zoom' }).selectOption('page-fit')
  await expect
    .poll(() =>
      worker.evaluate(
        async () => (await chrome.storage.local.get('preferences')).preferences?.defaultZoom,
      ),
    )
    .toBe('page-fit')
  await zoomSettings.getByRole('button', { name: 'Close settings', exact: true }).click()
  const features = await newPage()
  await features.goto(`${origin}/reader-features#page=1`)
  const featureReader = await readerFrame(features)
  await visiblePdf(featureReader)
  const featurePane = featureReader.locator('.reader-pane').first()
  const featureViewport = featurePane.locator('.pdf-container')
  const featureNumber = featureReader.getByRole('textbox', { name: 'Page number' })
  await expect(featureReader.getByRole('combobox', { name: 'Zoom' })).toHaveValue('page-fit')
  await featureViewport.focus()
  await features.keyboard.press('Control+Alt+g')
  await expect(featureNumber).toBeFocused()
  await featureNumber.fill('2')
  await featureNumber.press('Enter')
  await expect(featureNumber).toHaveValue('2')
  await featureViewport.focus()
  await features.keyboard.press('j')
  await expect(featureNumber).toHaveValue('3')
  await features.keyboard.press('k')
  await expect(featureNumber).toHaveValue('2')
  await features.keyboard.press('Control+Alt+0')
  await expect.poll(() => pdfScale(featurePane)).toBeCloseTo(4 / 3, 3)
  await features.keyboard.press('Control+Shift+0')
  await expect(featureReader.getByRole('combobox', { name: 'Zoom' })).toHaveValue('page-fit')
  await featureReader.getByRole('button', { name: 'Find in paper', exact: true }).click()
  await featureReader.getByRole('textbox', { name: 'Find in paper' }).fill('the')
  const hits = featureReader.locator('.match-count')
  await expect(hits).toHaveText(/^[1-9]\d* \/ (?:[2-9]|[1-9]\d+)$/)
  const previousHit = await hits.textContent()
  await featureViewport.focus()
  await features.keyboard.press('Control+g')
  await expect(hits).not.toHaveText(previousHit)
  await features.keyboard.press('Control+Shift+g')
  await expect(hits).toHaveText(previousHit)
  await featureReader.getByRole('button', { name: 'Close search' }).click()
  await featureNumber.fill('1')
  await featureNumber.press('Enter')
  const selectedText = featurePane.locator('.page[data-page-number="1"] .textLayer span').first()
  await selectedText.dblclick()
  const quote = await featureReader.evaluate(() => getSelection().toString().trim())
  assert(quote)
  await action(featureReader, 'Highlights and notes')
  const markDialog = featureReader.getByRole('dialog', { name: 'Highlights and notes' })
  await markDialog.getByRole('textbox', { name: 'Note on selected text' }).fill('Read next week.')
  await markDialog.getByRole('button', { name: 'Save note' }).click()
  const savedMarks = markDialog.getByRole('list', { name: 'Saved highlights and notes' })
  await expect(savedMarks).toContainText(quote)
  await expect(savedMarks).toContainText('Read next week.')
  await markDialog.getByRole('button', { name: 'Close highlights and notes' }).click()
  await expect(featurePane.locator('.pdf-mark-highlight').first()).toBeVisible()
  await features.reload()
  const refreshed = await readerFrame(features)
  await visiblePdf(refreshed)
  await action(refreshed, 'Highlights and notes')
  const refreshedDialog = refreshed.getByRole('dialog', { name: 'Highlights and notes' })
  await expect(
    refreshedDialog.getByRole('list', { name: 'Saved highlights and notes' }),
  ).toContainText('Read next week.')
  await refreshedDialog.getByRole('button', { name: 'Delete highlight' }).click()
  await expect(
    refreshedDialog.getByRole('list', { name: 'Saved highlights and notes' }),
  ).toHaveCount(0)
  console.log('PASS: default zoom, page and search shortcuts, and persistent highlights and notes')

  // Site access is optional and title-specific; PDF reading needs no host grant.
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.permissions, ['storage', 'scripting'])
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*'])
  assert.equal(manifest.manifest_version, 3)
  assert(!manifest.host_permissions)
  assert(!manifest.content_scripts)
  assert.equal(manifest.mime_types_handler['application/pdf'].handler_url, 'viewer.html')
  assert.deepEqual(errors, [])
  await writeFile(
    join(results, 'verification.json'),
    JSON.stringify({ version, requests, errors, extensionOrigin }, null, 2),
  )
  await mkdir('dist/chrome-store', { recursive: true })
  for (const name of ['store-reader.png', 'store-welcome.png'])
    await copyFile(join(results, name), join('dist/chrome-store', name))
  console.log(`All Chrome integration checks passed (${version}). Screenshots: ${results}`)
} catch (error) {
  if (context) {
    for (const [index, page] of context.pages().entries()) {
      await page.screenshot({ path: join(results, `failure-${index}.png`) }).catch(() => {})
      await writeFile(
        join(results, `failure-${index}.txt`),
        page
          .frames()
          .map((frame) => frame.url())
          .join('\n'),
      )
    }
  }
  throw error
} finally {
  await context?.close()
  await new Promise((resolve) => server.close(resolve))
  await rm(temporary, { recursive: true, force: true })
}
