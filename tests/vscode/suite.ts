import * as vscode from 'vscode'
import assert from 'node:assert/strict'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { ReaderState } from '../../src/shared/vscode'
import { connectKeyboard } from './keyboard'

interface Probe {
  ready: boolean
  canvases: number
  state: ReaderState
  error?: string
  fileStatus?: string
  indicators: number
  previews: number
  linkReturns: number
  links: number
  overflow: boolean
  bodyClass: string
  errors: string[]
  revision?: string
  pixel: number[]
  headerHeight: number
  inlineStatus: boolean
  innerToolbars: number
  paneNames: number
  titleVisible: boolean
  clippedControls: boolean
  scrollbars: Array<{
    color: string
    width: string
    border: string
    outline: string
    thumb: number[]
    track: number[]
  }>
  paneViews: Array<{ id: string; x: number; y: number; scrollTop: number; scale: number }>
}
const probe = (action?: string, value?: unknown) =>
  vscode.commands.executeCommand<Probe>('marginPdf.testProbe', action, value)
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check: (value: Probe) => boolean, label: string, timeout = 30_000) {
  const started = Date.now()
  let last: Probe | undefined
  while (Date.now() - started < timeout) {
    last = await probe()
    if (last?.ready && check(last)) return last
    await delay(150)
  }
  throw new Error(`${label}: ${JSON.stringify(last)}`)
}

function contrast(a: number[], b: number[]) {
  const luminance = (rgb: number[]) =>
    rgb.slice(0, 3).reduce((sum, channel, i) => {
      const value = channel / 255
      return (
        sum +
        [0.2126, 0.7152, 0.0722][i] *
          (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      )
    }, 0)
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

async function sourceLenses(uri: vscode.Uri, line?: number) {
  for (let i = 0; i < 50; i++) {
    const lenses = (
      (await vscode.commands.executeCommand<vscode.CodeLens[]>(
        'vscode.executeCodeLensProvider',
        uri,
      )) ?? []
    ).filter((lens) => lens.command?.command === 'marginPdf.showInPdf')
    if (
      line === undefined
        ? lenses.length === 0
        : lenses.length === 1 && lenses[0].range.start.line === line
    )
      return lenses
    await delay(100)
  }
  throw new Error(`Show in PDF CodeLens did not update for ${uri.toString()} at ${line}`)
}

export async function run() {
  const project = process.env.MARGIN_TEST_PROJECT!
  const extension = vscode.extensions.getExtension('margin-pdf.margin-pdf-reader')!
  assert(extension, 'Development extension is installed')
  await vscode.commands.executeCommand('workbench.action.closeAllEditors')
  await vscode.commands.executeCommand('workbench.action.closeSidebar')
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar')
  const chapter = await vscode.workspace.openTextDocument(
    vscode.Uri.file(join(project, 'chapter.tex')),
  )
  let editor = await vscode.window.showTextDocument(chapter, vscode.ViewColumn.One)
  editor.selection = new vscode.Selection(2, 1, 2, 1)
  for (let i = 0; i < 100 && !extension.isActive; i++) await delay(100)
  assert(extension.isActive, 'Opening LaTeX activates the extension before opening a PDF')
  const sourceUi = await connectKeyboard()
  const gutterVisible = async (visible: boolean) => {
    for (let i = 0; i < 50; i++) {
      const state = await sourceUi.sourceGutter()
      if (state.visible === visible) return state
      await delay(100)
    }
    throw new Error(`Source gutter lightbulb visibility did not become ${visible}`)
  }
  try {
    const initial = await gutterVisible(true)
    assert(initial.lineTops.length > 0, 'Source lines are visible')
    assert.equal(initial.statusBar, false, 'Show in PDF no longer occupies the status bar')
    assert.equal((await probe()).ready, false, 'Offering a gutter action does not open a PDF')
    for (const line of [3, 1, 2]) {
      editor.selection = new vscode.Selection(line, 1, line, 1)
      await delay(150)
      assert.deepEqual(
        (await sourceUi.sourceGutter()).lineTops,
        initial.lineTops,
        'Moving the cursor does not change source line positions',
      )
    }
    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>(
      'vscode.executeCodeLensProvider',
      chapter.uri,
    )
    assert(!(lenses ?? []).some((lens) => lens.command?.command === 'marginPdf.showInPdf'))
    const config = vscode.workspace.getConfiguration('marginPdf', chapter.uri)
    await config.update('showInPdfGutter', false, vscode.ConfigurationTarget.Workspace)
    await gutterVisible(false)
    await config.update('showInPdfGutter', undefined, vscode.ConfigurationTarget.Workspace)
    await gutterVisible(true)
    const editorConfig = vscode.workspace.getConfiguration('editor', chapter.uri)
    await editorConfig.update('codeLens', false, vscode.ConfigurationTarget.Workspace)
    await gutterVisible(true)
    await editorConfig.update('codeLens', undefined, vscode.ConfigurationTarget.Workspace)
    await vscode.languages.setTextDocumentLanguage(chapter, 'plaintext')
    await gutterVisible(false)
    await vscode.languages.setTextDocumentLanguage(chapter, 'latex')
    await gutterVisible(true)
    console.log('PASS: gutter lightbulb settings and stable source layout without CodeLens')

    const selection = editor.selection
    await sourceUi.sourceGutter(true)
    let chosen = false
    for (let i = 0; i < 50 && !chosen; i++) {
      chosen = await sourceUi.chooseSourceAction()
      if (!chosen) await delay(100)
    }
    assert(chosen, 'Native gutter menu offers Show in PDF')
    await until(
      (p) => p.canvases > 0 && p.state.snapshot.panes[0].position.page === 2 && p.indicators > 0,
      'Gutter action opens the PDF beside the source at its mapped location',
    )
    assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), chapter.uri.toString())
    assert(editor.selection.isEqual(selection))
    console.log(
      'PASS: clicking the gutter lightbulb and Show in PDF opens the compiled PDF without moving the cursor',
    )

    await config.update('showInPdfCodeLens', true, vscode.ConfigurationTarget.Workspace)
    const [lens] = await sourceLenses(chapter.uri, 2)
    assert.equal(lens.command?.arguments?.[0].lineNumber, 3)
    await gutterVisible(true)
    editor.selection = new vscode.Selection(3, 1, 3, 1)
    await sourceLenses(chapter.uri, 3)
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), '\n'))
    await sourceLenses(chapter.uri, 4)
    await vscode.commands.executeCommand('undo')
    editor.selection = selection
    await sourceLenses(chapter.uri, 2)

    // The two controls can also be configured in the opposite combination.
    await config.update('showInPdfGutter', false, vscode.ConfigurationTarget.Workspace)
    await gutterVisible(false)
    await sourceLenses(chapter.uri, 2)
    await config.update('showInPdfGutter', undefined, vscode.ConfigurationTarget.Workspace)
    await gutterVisible(true)
    await editorConfig.update('codeLens', false, vscode.ConfigurationTarget.Workspace)
    await sourceLenses(chapter.uri)
    await gutterVisible(true)
    await editorConfig.update('codeLens', undefined, vscode.ConfigurationTarget.Workspace)
    await sourceLenses(chapter.uri, 2)

    await probe('page', 3)
    await until(
      (p) => p.state.snapshot.panes[0].position.page === 3,
      'Move away before clicking CodeLens',
    )
    let clicked = false
    for (let i = 0; i < 50 && !clicked; i++) {
      clicked = await sourceUi.sourceLens(true)
      if (!clicked) await delay(100)
    }
    assert(clicked, 'The optional Show in PDF row is clickable')
    await until(
      (p) => p.state.snapshot.panes[0].position.page === 2 && p.indicators > 0,
      'CodeLens reveals the current source line in the PDF',
    )
    assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), chapter.uri.toString())
    assert(editor.selection.isEqual(selection))
    await config.update('showInPdfCodeLens', undefined, vscode.ConfigurationTarget.Workspace)
    await sourceLenses(chapter.uri)
    await gutterVisible(true)
    console.log(
      'PASS: opt-in CodeLens, cursor and edit tracking, independent controls and native click',
    )
  } finally {
    sourceUi.dispose()
  }
  await vscode.commands.executeCommand('workbench.action.closeAllEditors')
  await vscode.commands.executeCommand(
    'vscode.openWith',
    vscode.Uri.file(join(project, 'codec.pdf')),
    'marginPdf.reader',
  )
  const codecView = await until(
    (p) =>
      p.canvases > 0 &&
      p.pixel[0] > 180 &&
      p.pixel[1] < 60 &&
      p.pixel[2] < 60 &&
      p.pixel[3] === 255,
    'Bundled OpenJPEG WASM decodes a JPEG2000 image',
  )
  assert.deepEqual(codecView.errors, [])
  console.log('PASS: local rendering assets and OpenJPEG WASM decoding')
  await vscode.commands.executeCommand('workbench.action.closeAllEditors')
  editor = await vscode.window.showTextDocument(chapter, vscode.ViewColumn.One)
  editor.selection = new vscode.Selection(2, 1, 2, 1)
  await vscode.commands.executeCommand('marginPdf.openBeside')
  console.log('STEP: openBeside completed')
  let view = await until(
    (p) => p.canvases > 0 && p.links > 0,
    'PDF rendered with a real Blob worker',
  )
  assert.equal(view.state.snapshot.panes.length, 1)
  assert.equal(view.overflow, false)
  assert.equal(view.headerHeight, 42)
  assert.equal(view.innerToolbars, 0)
  assert.equal(view.paneNames, 0)
  assert.equal(view.titleVisible, false)
  assert.equal(view.clippedControls, false)
  console.log('PASS: shared reader renders inside a real VS Code webview')
  const theme = vscode.workspace.getConfiguration('workbench')
  try {
    for (const [name, bodyClass] of [
      ['Default Light Modern', 'vscode-light'],
      ['Default Dark Modern', 'vscode-dark'],
      ['Default High Contrast', 'vscode-high-contrast'],
      ['Default High Contrast Light', 'vscode-high-contrast-light'],
    ]) {
      await theme.update('colorTheme', name, vscode.ConfigurationTarget.Workspace)
      const themed = await until(
        (p) => p.bodyClass.split(' ').includes(bodyClass),
        `Switch to ${name}`,
      )
      assert(themed.scrollbars.length > 0)
      for (const scrollbar of themed.scrollbars) {
        assert.equal(scrollbar.color, 'auto', 'Host scrollbar colors do not override the thumb')
        assert.equal(scrollbar.width, '14px')
        assert.equal(scrollbar.border, '2px')
        assert.notEqual(scrollbar.outline, 'none')
        assert.equal(scrollbar.thumb[3], 255, 'Scrollbar thumb is opaque')
        assert(contrast(scrollbar.thumb, scrollbar.track) >= 3, `Visible scrollbar in ${name}`)
      }
    }
  } finally {
    await theme.update('colorTheme', undefined, vscode.ConfigurationTarget.Workspace)
  }
  console.log('PASS: opaque outlined PDF scrollbars in light, dark and high-contrast themes')

  const main = await vscode.workspace.openTextDocument(vscode.Uri.file(join(project, 'main.tex')))
  const otherEditor = await vscode.window.showTextDocument(main, vscode.ViewColumn.Three)
  otherEditor.selection = new vscode.Selection(4, 2, 4, 9)
  const otherSelection = otherEditor.selection
  await vscode.commands.executeCommand('marginPdf.showInPdf', { uri: chapter.uri, lineNumber: 3 })
  view = await until(
    (p) => p.state.snapshot.panes[0].position.page === 2 && p.indicators > 0,
    'Gutter arguments reach the included chapter while another visible file has focus',
  )
  assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), main.uri.toString())
  assert(otherEditor.selection.isEqual(otherSelection))
  await vscode.commands.executeCommand('workbench.action.closeGroup')
  editor = await vscode.window.showTextDocument(chapter, vscode.ViewColumn.One)
  editor.selection = new vscode.Selection(2, 1, 2, 1)
  await vscode.commands.executeCommand('marginPdf.showInPdf', { uri: chapter.uri, lineNumber: 3 })
  await vscode.commands.executeCommand('marginPdf.showInPdf', { uri: main.uri, lineNumber: 5 })
  await until(
    (p) => p.state.snapshot.panes[0].position.page === 1 && p.indicators > 0,
    'The gutter line overrides the current cursor',
  )
  await Promise.all([
    vscode.commands.executeCommand('marginPdf.showInPdf', { uri: main.uri, lineNumber: 5 }),
    vscode.commands.executeCommand('marginPdf.showInPdf', { uri: chapter.uri, lineNumber: 3 }),
  ])
  await until(
    (p) => p.state.snapshot.panes[0].position.page === 2 && p.indicators > 0,
    'The latest requested source location wins',
  )
  console.log('PASS: gutter document/line arguments, unchanged source selection and rapid requests')
  await vscode.window.showTextDocument(main, vscode.ViewColumn.One)
  await probe('click', {
    selector: '.active-pane .page[data-page-number="2"] .textLayer span',
    ctrl: true,
  })
  for (
    let i = 0;
    i < 50 && vscode.window.activeTextEditor?.document.uri.fsPath !== chapter.uri.fsPath;
    i++
  )
    await delay(100)
  assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, chapter.uri.fsPath)
  assert((vscode.window.activeTextEditor?.selection.active.line ?? -1) >= 1)
  await until((p) => !p.error, 'Inverse SyncTeX succeeds')
  console.log('PASS: source-to-PDF and Ctrl+click PDF-to-source SyncTeX')

  await probe('command', 'back')
  await until(
    (p) => p.state.snapshot.panes[0].position.page === 1 && p.links > 0,
    'Return to the linked first page',
  )
  await probe('hover', '.active-pane .linkAnnotation a')
  await until((p) => p.previews > 0, 'Hover previews remain available')
  await probe('click', { selector: '.active-pane .linkAnnotation a' })
  await until(
    (p) => p.state.snapshot.panes[0].position.page === 2 && p.linkReturns === 1,
    'An internal link shows the floating return button',
  )
  await probe('click', { selector: '.active-pane .link-return' })
  await until(
    (p) => p.state.snapshot.panes[0].position.page === 1 && p.linkReturns === 0,
    'The floating button returns to the link origin',
  )
  await probe('click', { selector: '.active-pane .linkAnnotation a', ctrl: true })
  view = await until(
    (p) =>
      p.state.snapshot.panes.length === 2 &&
      p.state.snapshot.panes[1].position.page === 2 &&
      p.canvases >= 2,
    'Ctrl+click on a link creates the reference pane',
  )
  assert.equal(view.state.snapshot.panes[0].position.page, 1)
  assert.equal(view.state.snapshot.panes[1].position.page, 2)
  assert.equal(view.headerHeight, 42)
  assert.equal(view.innerToolbars, 0)
  assert.equal(view.paneNames, 0)
  assert.equal(view.clippedControls, false)
  await probe('command', 'rotate')
  await probe('command', 'zoom-in')
  view = await until(
    (p) => p.state.snapshot.panes[0].position.rotation === 90,
    'Rotation is retained',
  )
  // Keep the rotated pages larger than the viewport so their mapped positions
  // can be scrolled to, even with multiple editor groups on a tall test display.
  for (let i = 0; i < 12 && Number(view.state.snapshot.panes[0].position.zoom) < 1.2; i++)
    view = await probe('command', 'zoom-in')
  editor = await vscode.window.showTextDocument(chapter, vscode.ViewColumn.One)
  editor.selection = new vscode.Selection(2, 1, 2, 1)
  await vscode.commands.executeCommand('marginPdf.syncFromCursor')
  view = await until(
    (p) => p.state.snapshot.panes[0].position.page === 2 && p.indicators > 0,
    'Forward SyncTeX works after rotation and zoom',
  )
  assert.equal(view.state.snapshot.panes[1].position.page, 2)
  await vscode.commands.executeCommand('marginPdf.showInPdf', { uri: main.uri, lineNumber: 5 })
  view = await until(
    (p) => p.state.snapshot.panes[0].position.page === 1 && p.indicators > 0,
    'Show in PDF moves only the selected pane',
  )
  assert.equal(view.state.snapshot.panes[1].position.page, 2)
  await vscode.commands.executeCommand('marginPdf.syncFromCursor')
  view = await until(
    (p) => p.state.snapshot.panes[0].position.page === 2 && p.indicators > 0,
    'The existing cursor command still uses the cursor location',
  )
  console.log('PASS: link precedence, previews, independent panes, rotation and zoom')

  const pdf = join(project, 'build output', 'main.pdf')
  const keyboard = await connectKeyboard()
  try {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      vscode.Uri.file(pdf),
      'marginPdf.reader',
      {
        viewColumn: vscode.ViewColumn.Two,
        preserveFocus: false,
        preview: false,
      },
    )
    await probe('focus')
    const interfaceScale = await keyboard.interfaceScale()
    const inactiveZoom = view.state.snapshot.panes[1].position.zoom
    for (const [key, code, virtualKey, shift, keypad] of [
      ['=', 'Equal', 187, false, false],
      ['+', 'Equal', 187, true, false],
      ['+', 'NumpadAdd', 107, false, true],
      ['-', 'Minus', 189, false, false],
      ['-', 'NumpadSubtract', 109, false, true],
    ] as const) {
      const before = Number(view.state.snapshot.panes[0].position.zoom)
      await keyboard.press(key, code, virtualKey, shift, keypad)
      view = await until(
        (p) => Number(p.state.snapshot.panes[0].position.zoom) !== before,
        `Native PDF zoom shortcut: ${code}`,
      )
      const factor = key === '-' ? 1 / 1.2 : 1.2
      assert(
        Math.abs(Number(view.state.snapshot.panes[0].position.zoom) / before - factor) < 0.001,
        'Each keypress changes PDF zoom exactly once',
      )
      assert.equal(view.state.snapshot.panes[1].position.zoom, inactiveZoom)
      assert.equal(
        await keyboard.interfaceScale(),
        interfaceScale,
        'VS Code interface scale stays fixed',
      )
    }
    for (const delta of [-100, 100, -10]) {
      const before = view.paneViews[0]
      await keyboard.wheel(before.x, before.y, delta, true)
      view = await until(
        (p) => p.paneViews[0].scale !== before.scale,
        'Ctrl+mouse wheel zooms the PDF',
      )
      assert(Math.abs(view.paneViews[0].scale / before.scale - 1.2 ** (-delta / 100)) < 0.001)
      assert.equal(view.state.snapshot.panes[1].position.zoom, inactiveZoom)
      assert.equal(await keyboard.interfaceScale(), interfaceScale)
    }
    const beforeScroll = view.paneViews[0]
    const zoomBeforeScroll = view.state.snapshot.panes[0].position.zoom
    await keyboard.wheel(beforeScroll.x, beforeScroll.y, -160)
    view = await until(
      (p) => p.paneViews[0].scrollTop !== beforeScroll.scrollTop,
      'Ordinary mouse wheel scrolls the PDF',
    )
    assert.equal(view.state.snapshot.panes[0].position.zoom, zoomBeforeScroll)
    const hovered = view.paneViews[1]
    await keyboard.wheel(hovered.x, hovered.y, -100, true)
    view = await until(
      (p) => p.paneViews[1].scale !== hovered.scale,
      'Ctrl+mouse wheel zooms the pane under the pointer',
    )
    assert.equal(view.state.snapshot.activePaneId, hovered.id)
    assert(Math.abs(view.paneViews[1].scale / hovered.scale - 1.2) < 0.001)
    assert.equal(view.state.snapshot.panes[0].position.zoom, zoomBeforeScroll)
    assert.equal(await keyboard.interfaceScale(), interfaceScale)
    console.log('PASS: native Ctrl+wheel zoom, ordinary scrolling and independent hovered panes')
    const pdfZoom = view.state.snapshot.panes[0].position.zoom
    await vscode.window.showTextDocument(chapter, vscode.ViewColumn.One)
    await keyboard.press('=', 'Equal', 187)
    for (let i = 0; i < 50 && (await keyboard.interfaceScale()) === interfaceScale; i++)
      await delay(100)
    assert.notEqual(
      await keyboard.interfaceScale(),
      interfaceScale,
      'Source-editor shortcuts retain VS Code zoom',
    )
    assert.equal((await probe()).state.snapshot.panes[0].position.zoom, pdfZoom)
    await vscode.commands.executeCommand('workbench.action.zoomReset')
    for (let i = 0; i < 50 && (await keyboard.interfaceScale()) !== interfaceScale; i++)
      await delay(100)
    assert.equal(await keyboard.interfaceScale(), interfaceScale)
  } finally {
    keyboard.dispose()
  }
  // Workbench zoom resizes the webview asynchronously. Let its PDF positions
  // settle before checking that a failed SyncTeX request leaves them untouched.
  let previousPositions = ''
  let stablePositions = 0
  for (let i = 0; i < 40 && stablePositions < 3; i++) {
    const positions = JSON.stringify(
      (await probe()).state.snapshot.panes.map((pane) => pane.position),
    )
    stablePositions = positions === previousPositions ? stablePositions + 1 : 0
    previousPositions = positions
    await delay(50)
  }
  assert.equal(stablePositions, 3, 'PDF positions settle after resetting workbench zoom')
  const saved = structuredClone((await probe()).state.snapshot)
  console.log(
    'PASS: native PDF zoom shortcuts leave the other pane and VS Code interface unchanged',
  )

  const mapping = join(project, 'build output', 'main.synctex.gz')
  await rename(mapping, `${mapping}.away`)
  try {
    const before = (await probe()).state.snapshot.panes[0].position
    await vscode.commands.executeCommand('marginPdf.showInPdf', { uri: main.uri, lineNumber: 5 })
    const readable = await probe()
    assert(readable.canvases > 0, 'Missing mapping data leaves the PDF readable')
    assert.deepEqual(readable.state.snapshot.panes[0].position, before)
  } finally {
    await rename(`${mapping}.away`, mapping)
  }
  console.log('PASS: missing SyncTeX data leaves the current PDF and reading position intact')

  const beforeBuild = view.revision
  const mainPath = join(project, 'main.tex')
  await writeFile(
    mainPath,
    (await readFile(mainPath, 'utf8')).replace('Introduction', 'Rebuilt introduction'),
  )
  await promisify(execFile)(
    'pdflatex',
    [
      '-interaction=batchmode',
      '-halt-on-error',
      '-synctex=1',
      '-output-directory=build output',
      'main.tex',
    ],
    { cwd: project },
  )
  view = await until(
    (p) => p.revision !== beforeBuild && p.canvases > 0,
    'A real LaTeX rebuild reloads',
  )
  view = await until(
    (p) => /Updated from disk/.test(p.fileStatus ?? ''),
    'Disk-update status appears',
  )
  assert.equal(view.inlineStatus, true)
  assert.equal(view.headerHeight, 42)
  await probe('click', {
    selector: '.file-update-banner button[aria-label="Dismiss update message"]',
  })
  await until((p) => !p.fileStatus, 'Disk-update status can be dismissed')
  const bytes = await readFile(pdf)
  const previous = view.revision
  await writeFile(`${pdf}.replacement`, bytes)
  await rename(`${pdf}.replacement`, pdf)
  view = await until(
    (p) => p.revision !== previous && p.canvases > 0,
    'Atomic PDF replacement reloads',
  )
  assert.equal(view.state.snapshot.panes.length, 2)
  assert.equal(view.state.snapshot.panes[0].position.rotation, saved.panes[0].position.rotation)
  assert.equal(view.state.snapshot.panes[0].position.zoom, saved.panes[0].position.zoom)
  await until((p) => !p.fileStatus, 'Disk-update status expires after 15 seconds', 20_000)
  await writeFile(pdf, Buffer.from('temporarily incomplete PDF'))
  view = await until(
    (p) => /Keeping the current PDF/i.test(p.fileStatus ?? ''),
    'An incomplete build retains the readable version',
  )
  assert(view.canvases > 0)
  await writeFile(`${pdf}.replacement`, bytes)
  await rename(`${pdf}.replacement`, pdf)
  await until(
    (p) => !/Keeping the current PDF/i.test(p.fileStatus ?? '') && p.canvases > 0,
    'A valid replacement recovers',
  )
  await rename(pdf, `${pdf}.away`)
  await until(
    (p) => /temporarily unavailable/i.test(p.fileStatus ?? '') && p.canvases > 0,
    'A missing PDF retains the readable version',
  )
  await rename(`${pdf}.away`, pdf)
  await until(
    (p) => !/temporarily unavailable/i.test(p.fileStatus ?? '') && p.canvases > 0,
    'A returned PDF recovers',
  )
  console.log('PASS: atomic reload, position preservation and invalid-output recovery')

  await delay(600)
  await vscode.commands.executeCommand('workbench.action.closeAllEditors')
  editor = await vscode.window.showTextDocument(chapter, vscode.ViewColumn.One)
  await vscode.commands.executeCommand('marginPdf.openBeside')
  view = await until(
    (p) => p.canvases > 0 && p.state.snapshot.panes.length === 2,
    'Reading state restores after reopening',
  )
  assert.equal(view.state.snapshot.panes[0].position.rotation, 90)
  const themes = vscode.extensions.all.flatMap(
    (e) => e.packageJSON.contributes?.themes ?? [],
  ) as Array<{ id?: string; label: string; uiTheme: string }>
  for (const kind of ['vs', 'vs-dark', 'hc-black']) {
    const theme = themes.find((theme) => theme.uiTheme === kind)
    assert(theme, `Built-in theme exists: ${kind}`)
    await vscode.workspace
      .getConfiguration('workbench')
      .update('colorTheme', theme.id ?? theme.label, vscode.ConfigurationTarget.Global)
    const cssClass =
      kind === 'vs' ? 'vscode-light' : kind === 'vs-dark' ? 'vscode-dark' : 'vscode-high-contrast'
    view = await until((p) => p.bodyClass.includes(cssClass), `${kind} theme is applied`)
    assert.equal(view.overflow, false)
    assert.deepEqual(view.errors, [])
  }
  console.log('PASS: workspace state restoration and light/dark/high-contrast themes')
}
