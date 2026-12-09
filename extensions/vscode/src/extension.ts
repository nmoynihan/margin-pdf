import * as vscode from 'vscode'
import { createHash, randomBytes } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { dirname, resolve, extname, relative } from 'node:path'
import { DocumentMonitor } from '../../../src/main/DocumentMonitor'
import { describePdf, readPdf } from '../../../src/shared/pdf-file'
import { sanitizeSession } from '../../../src/shared/session'
import { externalUrl } from '../../../src/shared/external-url'
import type { DocumentDescriptor } from '../../../src/shared/types'
import type { PdfPoint, SyncTarget } from '../../../src/shared/reader-host'
import type { HostMessage, ReaderState, WebviewMessage } from '../../../src/shared/vscode'
import { conventionalPdf, isFile, isWithin, resolveInput, sourceRoot } from './paths'
import { forward, reverse } from './synctex'
import { registerSourceActions, type SourceLine } from './source-actions'
import { SourceCodeLensProvider } from './source-codelens'

interface Pairing {
  pdf: string
  cwd: string
}
interface Panel {
  webviewPanel: vscode.WebviewPanel
  ready: boolean
  reading: boolean
  reverse?: AbortController
  target?: SyncTarget
}
interface PdfDocument extends vscode.CustomDocument {
  id: string
  path: string
  descriptor: DocumentDescriptor
  panels: Set<Panel>
}
const viewType = 'marginPdf.reader'
const html = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

export function activate(context: vscode.ExtensionContext) {
  const documents = new Map<string, PdfDocument>()
  let requestId = 0
  let forwardRequest: AbortController | undefined
  let reverseRequest: AbortController | undefined
  const probes = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void }>()
  const pairings = new Map(
    Object.entries(context.workspaceState.get<Record<string, Pairing>>('pairings', {})),
  )
  const post = (panel: Panel, message: HostMessage) =>
    panel.webviewPanel.webview.postMessage(message).then(
      (sent) => sent,
      () => false,
    )
  const monitor = new DocumentMonitor(
    async (id) => {
      const document = documents.get(id)
      if (!document) throw new Error('Document closed.')
      return describePdf(document.path, id)
    },
    (change) => {
      const document = documents.get(change.id)
      if (!document) return
      if (change.descriptor) document.descriptor = change.descriptor
      for (const panel of document.panels)
        if (panel.ready) void post(panel, { type: 'change', change })
    },
  )
  context.subscriptions.push({ dispose: () => monitor.stop() })
  const updateMonitor = () =>
    monitor.setDocuments([...documents.values()].map((document) => document.descriptor))
  const guardLocal = (uri?: vscode.Uri) => {
    if (vscode.env.remoteName || (uri && uri.scheme !== 'file'))
      throw new Error(
        'Margin PDF currently supports local desktop files. Remote workspaces are not supported yet.',
      )
  }
  const guardSync = () => {
    guardLocal()
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace to run SyncTeX.')
  }
  const workspaceRoots = async () => {
    const roots = await Promise.allSettled(
      (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === 'file')
        .map((folder) => realpath(folder.uri.fsPath)),
    )
    return roots.flatMap((root) => (root.status === 'fulfilled' ? [root.value] : []))
  }
  const report = (operation: () => Promise<unknown>) =>
    operation().catch((error: Error) => {
      if (error.name === 'AbortError') return
      console.error('Margin PDF:', error.message)
      void vscode.window.showErrorMessage(error.message)
    })
  const savePairing = async (source: string, root: string, pairing: Pairing) => {
    pairings.set(source, pairing)
    pairings.set(root, pairing)
    await context.workspaceState.update('pairings', Object.fromEntries(pairings))
  }
  const resolvePdf = async (
    source: vscode.Uri,
    select = false,
  ): Promise<vscode.Uri | undefined> => {
    guardLocal(source)
    if (extname(source.fsPath).toLowerCase() === '.pdf') return source
    guardSync()
    const canonical = await realpath(source.fsPath)
    const roots = (await workspaceRoots()).filter((root) => isWithin(root, canonical))
    const root = await sourceRoot(canonical, roots.length ? roots : [dirname(canonical)])
    const pairing = pairings.get(source.fsPath) ?? pairings.get(root)
    if (!select && pairing && (await isFile(pairing.pdf))) return vscode.Uri.file(pairing.pdf)
    const outDir = vscode.workspace
      .getConfiguration('latex-workshop', vscode.Uri.file(root))
      .get<string>('latex.outDir', '%DIR%')
    const conventional = conventionalPdf(root, outDir)
    let pdf =
      !select && conventional && (await isFile(conventional))
        ? vscode.Uri.file(conventional)
        : undefined
    if (!pdf) {
      const selected = await vscode.window.showOpenDialog({
        title: 'Associate this source with its compiled PDF',
        defaultUri: vscode.Uri.file(conventional ?? dirname(root)),
        filters: { PDF: ['pdf'] },
        canSelectMany: false,
      })
      pdf = selected?.[0]
    }
    if (pdf) await savePairing(source.fsPath, root, { pdf: pdf.fsPath, cwd: dirname(root) })
    return pdf
  }
  const pairingFor = (pdf: string) => [...pairings.values()].find((p) => !relative(pdf, p.pdf))
  const options = (uri: vscode.Uri, cwd: string, signal: AbortSignal) => {
    const config = vscode.workspace.getConfiguration('marginPdf', uri)
    const directory = config.get<string>('synctexDirectory', '')
    return {
      executable: config.get<string>('synctexPath', 'synctex'),
      cwd,
      directory: directory ? resolve(cwd, directory) : undefined,
      signal,
    }
  }
  const savedState = (document: PdfDocument, value: unknown): ReaderState | undefined => {
    if (!value || typeof value !== 'object') return
    const state = value as ReaderState
    const clean = sanitizeSession({ version: 1, tabs: [state.snapshot], sidebar: state.sidebar })
    const snapshot = clean.tabs.find((tab) => tab.documentId === document.id)
    return snapshot ? { snapshot, sidebar: clean.sidebar } : undefined
  }
  const provider: vscode.CustomReadonlyEditorProvider<PdfDocument> = {
    async openCustomDocument(uri) {
      guardLocal(uri)
      if (extname(uri.fsPath).toLowerCase() !== '.pdf') throw new Error('Choose a PDF file.')
      const path = await realpath(uri.fsPath)
      const id = createHash('sha256')
        .update(process.platform === 'win32' ? uri.fsPath.toLowerCase() : uri.fsPath)
        .digest('hex')
        .slice(0, 32)
      const document: PdfDocument = {
        id,
        uri,
        path,
        descriptor: await describePdf(path, id),
        panels: new Set(),
        dispose() {
          documents.delete(id)
          updateMonitor()
        },
      }
      documents.set(id, document)
      updateMonitor()
      return document
    },
    async resolveCustomEditor(document, webviewPanel) {
      const panel: Panel = { webviewPanel, ready: false, reading: false }
      document.panels.add(panel)
      const media = vscode.Uri.joinPath(context.extensionUri, 'dist', 'media')
      webviewPanel.webview.options = { enableScripts: true, localResourceRoots: [media] }
      const resource = (path: string) =>
        webviewPanel.webview.asWebviewUri(vscode.Uri.joinPath(media, path)).toString()
      const nonce = randomBytes(16).toString('hex')
      const source = webviewPanel.webview.cspSource
      webviewPanel.webview.html = `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; style-src ${source} 'unsafe-inline'; img-src ${source} data: blob:; font-src ${source} blob:; connect-src ${source}; worker-src blob:; object-src 'none'; base-uri 'none'; form-action 'none';"><meta name="margin-assets" content="${html(resource('pdfjs/'))}"><meta name="margin-testing" content="${context.extensionMode === vscode.ExtensionMode.Test}"><link rel="stylesheet" href="${html(resource('reader.css'))}"></head><body><div id="root"></div><script nonce="${nonce}" type="module" src="${html(resource('reader.js'))}"></script></body></html>`
      const listener = webviewPanel.webview.onDidReceiveMessage(async (message: WebviewMessage) => {
        if (!message || typeof message !== 'object') return
        if (message.type === 'ready') {
          panel.ready = true
          void post(panel, {
            type: 'change',
            change: { id: document.id, descriptor: document.descriptor },
          })
          if (panel.target) void post(panel, { type: 'sync', target: panel.target })
          return
        }
        if (
          message.type === 'probe-result' &&
          context.extensionMode === vscode.ExtensionMode.Test
        ) {
          probes.get(message.id)?.resolve(message.value)
          return
        }
        if (message.type !== 'request' || !Number.isSafeInteger(message.id) || message.id < 0)
          return
        try {
          let value: unknown
          switch (message.method) {
            case 'bootstrap':
              value = {
                descriptor: document.descriptor,
                state: savedState(document, context.workspaceState.get(`reader:${document.id}`)),
              }
              break
            case 'read': {
              if (panel.reading) throw new Error('The PDF is already loading. Try again shortly.')
              panel.reading = true
              try {
                const bytes = await readPdf(document.path)
                value =
                  bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
                    ? bytes.buffer
                    : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
              } finally {
                panel.reading = false
              }
              break
            }
            case 'save': {
              const state = savedState(document, message.args)
              if (!state) throw new Error('Invalid reading state.')
              await context.workspaceState.update(`reader:${document.id}`, state)
              break
            }
            case 'close':
              webviewPanel.dispose()
              break
            case 'external': {
              await vscode.env.openExternal(vscode.Uri.parse(externalUrl(message.args)))
              break
            }
            case 'reverse': {
              guardSync()
              const { point, revision } = (message.args ?? {}) as {
                point?: PdfPoint
                revision?: string
              }
              if (
                !point ||
                !Number.isSafeInteger(point.page) ||
                point.page < 1 ||
                !Number.isFinite(point.x) ||
                !Number.isFinite(point.y)
              )
                throw new Error('Invalid PDF coordinates.')
              reverseRequest?.abort()
              const job = new AbortController()
              reverseRequest = panel.reverse = job
              const { signal } = job
              const pairing = pairingFor(document.uri.fsPath)
              const roots = await workspaceRoots()
              const project = pairing ? await realpath(pairing.cwd) : document.path
              const workspaces = roots.filter((root) => isWithin(root, project))
              if (!pairing && !workspaces.length)
                throw new Error('Associate this PDF with a source project before using SyncTeX.')
              const cwd = pairing ? project : workspaces.sort((a, b) => b.length - a.length)[0]
              const current = await describePdf(document.path, document.id)
              if (revision !== current.revision)
                throw new Error('The PDF changed. Wait for the reader to reload and try again.')
              signal.throwIfAborted()
              const result = await reverse(options(document.uri, cwd, signal), document.path, point)
              const input = await resolveInput(result.input, cwd, document.path, workspaces)
              if (signal.aborted) break
              const sourceDocument = await vscode.workspace.openTextDocument(vscode.Uri.file(input))
              if (signal.aborted) break
              const line = Math.min(sourceDocument.lineCount - 1, result.line - 1)
              const column = Math.min(
                sourceDocument.lineAt(line).text.length,
                Math.max(0, result.column - 1),
              )
              const editor = await vscode.window.showTextDocument(sourceDocument, {
                viewColumn:
                  vscode.window.visibleTextEditors.find((e) => e.document.uri.fsPath === input)
                    ?.viewColumn ?? vscode.ViewColumn.One,
                preserveFocus: false,
                preview: false,
              })
              if (signal.aborted) break
              const position = new vscode.Position(line, column)
              editor.selection = new vscode.Selection(position, position)
              editor.revealRange(
                new vscode.Range(position, position),
                vscode.TextEditorRevealType.InCenterIfOutsideViewport,
              )
              break
            }
            default:
              throw new Error('Unknown reader request.')
          }
          void post(panel, { type: 'result', id: message.id, value })
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError')
            void post(panel, { type: 'result', id: message.id })
          else void post(panel, { type: 'result', id: message.id, error: (error as Error).message })
        }
      })
      webviewPanel.onDidDispose(() => {
        panel.reverse?.abort()
        listener.dispose()
        document.panels.delete(panel)
      })
    },
  }
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(viewType, provider, {
      supportsMultipleEditorsPerDocument: true,
      webviewOptions: { retainContextWhenHidden: true },
    }),
  )
  const sourceUri = (uri?: vscode.Uri) => uri ?? vscode.window.activeTextEditor?.document.uri
  const openBeside = async (uri?: vscode.Uri, select = false) => {
    const source = sourceUri(uri)
    if (!source) throw new Error('Open a LaTeX source or select a PDF first.')
    const pdf = await resolvePdf(source, select)
    if (pdf)
      await vscode.commands.executeCommand('vscode.openWith', pdf, viewType, {
        viewColumn: vscode.ViewColumn.Beside,
        preserveFocus: true,
        preview: false,
      })
    return pdf
  }
  const syncFromSource = async (uri: vscode.Uri, position: vscode.Position) => {
    guardSync()
    guardLocal(uri)
    forwardRequest?.abort()
    forwardRequest = new AbortController()
    const { signal } = forwardRequest
    const sourceDocument = await vscode.workspace.openTextDocument(uri)
    if (signal.aborted) return
    if (position.line >= sourceDocument.lineCount)
      throw new Error('This source line is no longer available. Try again.')
    const source = uri.fsPath
    const line = position.line + 1
    const column = position.character + 1
    const pdf = await resolvePdf(uri)
    if (!pdf || signal.aborted) return
    const path = await realpath(pdf.fsPath)
    const before = await describePdf(path, '')
    const cwd = pairingFor(pdf.fsPath)?.cwd ?? dirname(source)
    const target = await forward(options(pdf, cwd, signal), path, source, line, column)
    if (signal.aborted) return
    let document = [...documents.values()].find((d) => d.uri.toString() === pdf.toString())
    if (!document?.panels.size) {
      await vscode.commands.executeCommand('vscode.openWith', pdf, viewType, {
        viewColumn: vscode.ViewColumn.Beside,
        preserveFocus: true,
        preview: false,
      })
      document = [...documents.values()].find((d) => d.uri.toString() === pdf.toString())
    }
    if (!document || signal.aborted) return
    const latest = await describePdf(document.path, document.id)
    if (before.revision !== latest.revision)
      throw new Error('The PDF changed during SyncTeX. Try again.')
    if (latest.revision !== document.descriptor.revision) {
      document.descriptor = latest
      for (const open of document.panels)
        if (open.ready)
          void post(open, { type: 'change', change: { id: document.id, descriptor: latest } })
    }
    const panel =
      [...document.panels].find((p) => p.webviewPanel.visible) ?? [...document.panels][0]
    if (!panel) return
    panel.webviewPanel.reveal(panel.webviewPanel.viewColumn, true)
    panel.target = { ...target, revision: latest.revision, requestId: ++requestId }
    if (panel.ready) await post(panel, { type: 'sync', target: panel.target })
  }
  const syncFromCursor = async () => {
    guardSync()
    const editor = vscode.window.activeTextEditor
    if (!editor) throw new Error('Place the cursor in a LaTeX source file first.')
    await syncFromSource(editor.document.uri, editor.selection.active)
  }
  const showInPdf = async (source?: SourceLine) => {
    guardSync()
    if (
      !source ||
      !(source.uri instanceof vscode.Uri) ||
      !Number.isSafeInteger(source.lineNumber) ||
      source.lineNumber < 1
    )
      throw new Error('Choose a line in a LaTeX source file first.')
    await syncFromSource(source.uri, new vscode.Position(source.lineNumber - 1, 0))
  }
  const sourceCodeLens = new SourceCodeLensProvider()
  const zoom = (command: 'zoom-in' | 'zoom-out') => {
    const panel = [...documents.values()]
      .flatMap((document) => [...document.panels])
      .find((panel) => panel.webviewPanel.active)
    if (panel?.ready) return post(panel, { type: 'command', command })
  }
  context.subscriptions.push(
    registerSourceActions(),
    sourceCodeLens,
    vscode.languages.registerCodeLensProvider(
      { language: 'latex', scheme: 'file' },
      sourceCodeLens,
    ),
    vscode.commands.registerCommand('marginPdf.openBeside', (uri?: vscode.Uri) =>
      report(() => openBeside(uri)),
    ),
    vscode.commands.registerCommand('marginPdf.selectPdf', () =>
      report(() => openBeside(undefined, true)),
    ),
    vscode.commands.registerCommand('marginPdf.syncFromCursor', () => report(syncFromCursor)),
    vscode.commands.registerCommand('marginPdf.showInPdf', (source?: SourceLine) =>
      report(() => showInPdf(source)),
    ),
    vscode.commands.registerCommand('marginPdf.zoomIn', () => zoom('zoom-in')),
    vscode.commands.registerCommand('marginPdf.zoomOut', () => zoom('zoom-out')),
  )
  if (context.extensionMode === vscode.ExtensionMode.Test)
    context.subscriptions.push(
      vscode.commands.registerCommand(
        'marginPdf.testProbe',
        async (action?: string, value?: unknown) => {
          const document = [...documents.values()][0]
          const panel = document && [...document.panels][0]
          if (!panel?.ready) return { ready: false }
          const id = ++requestId
          return new Promise((resolveProbe, reject) => {
            const timer = setTimeout(() => {
              probes.delete(id)
              reject(new Error('Webview probe timed out.'))
            }, 10_000)
            probes.set(id, {
              resolve(value) {
                clearTimeout(timer)
                probes.delete(id)
                resolveProbe(value)
              },
              reject,
            })
            void post(panel, { type: 'probe', id, action, value })
          })
        },
      ),
    )
}
