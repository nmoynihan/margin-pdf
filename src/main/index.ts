import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  protocol,
  session,
  shell,
} from 'electron'
import { dirname, join, relative, resolve, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { ReaderStore } from './store'
import { DocumentMonitor } from './DocumentMonitor'
import type { AppCommand, DesktopEvents, IpcRequests } from '../shared/types'
import { productionCSP, validateArguments } from './security'
import { zoomShortcut } from '../shared/shortcuts'
import { MarkStore } from './MarkStore'
import { writePrivateFile } from './atomic-file'
import { externalUrl } from '../shared/external-url'
import { MAX_OPEN_DOCUMENTS } from '../shared/limits'
import { ChatGPTConnection } from './chatgpt/connection'
import { answerQuestion } from './chatgpt/answer'

const here = dirname(fileURLToPath(import.meta.url))
const developmentURL = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
const userDataOverride = process.env.MARGIN_PDF_USER_DATA ?? process.env.PDF_JUNKIE_USER_DATA
if (userDataOverride) app.setPath('userData', resolve(userDataOverride))
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])
app.setName('Margin PDF')

// Reuse an existing profile so the rename preserves papers, positions and preferences.
if (!userDataOverride && !existsSync(join(app.getPath('userData'), 'reader-state.json'))) {
  const legacyProfile = ['PDF Junkie', 'pdf-junkie']
    .map((name) => join(app.getPath('appData'), name))
    .find((directory) => existsSync(join(directory, 'reader-state.json')))
  if (legacyProfile) app.setPath('userData', legacyProfile)
}

let window: BrowserWindow | null = null
let store: ReaderStore
let rendererReady = false
let closing = false
let quitting = false
let safeMode = process.argv.includes('--safe-mode')
let compact = process.argv.includes('--compact')

function setCompact(value: boolean) {
  compact = value
  const item = Menu.getApplicationMenu()?.getMenuItemById('compact-mode')
  if (item) item.checked = value
  send('compact-mode', value)
}
let nativePrint: symbol | undefined
let draining = false

function send<K extends keyof DesktopEvents>(channel: K, value: DesktopEvents[K]) {
  window?.webContents.send(channel, value)
}
const nativePath = (value: string) => (/^file:/i.test(value) ? fileURLToPath(value) : value)
const isPdfArgument = (value: string) => {
  try {
    return !value.startsWith('-') && extname(nativePath(value)).toLowerCase() === '.pdf'
  } catch {
    return false
  }
}
const argumentPaths = (args: string[], directory: string) =>
  args.filter(isPdfArgument).map((path) => resolve(directory, nativePath(path)))
let pendingPaths = argumentPaths(process.argv.slice(app.isPackaged ? 1 : 2), process.cwd())

async function openPaths(paths: string[]) {
  const descriptors = []
  const unique = [...new Set(paths)]
  if (unique.length > MAX_OPEN_DOCUMENTS)
    send('open-error', `You can open up to ${MAX_OPEN_DOCUMENTS} PDFs at a time.`)
  for (const path of unique.slice(0, MAX_OPEN_DOCUMENTS)) {
    try {
      descriptors.push(await store.register(nativePath(path)))
    } catch (error) {
      send(
        'open-error',
        `Could not open ${path.split(/[\\/]/).at(-1)}: ${(error as Error).message}`,
      )
    }
  }
  return descriptors
}

async function drainPaths() {
  if (!rendererReady || draining) return
  draining = true
  try {
    while (rendererReady && pendingPaths.length) {
      const paths = pendingPaths.splice(0)
      const files = await openPaths(paths)
      if (rendererReady) send('files-opened', files)
      else pendingPaths.unshift(...paths)
    }
  } finally {
    draining = false
  }
}

function deliverPaths(paths: string[]) {
  pendingPaths.push(...paths)
  if (!rendererReady || !store) return
  void drainPaths()
  window?.show()
  window?.focus()
}

app.on('open-file', (event, path) => {
  event.preventDefault()
  deliverPaths([path])
})
const locked = app.requestSingleInstanceLock()
if (!locked) app.quit()
else {
  app.on('second-instance', (_event, argv, workingDirectory) => {
    if (argv.includes('--compact')) setCompact(true)
    deliverPaths(argumentPaths(argv, workingDirectory))
  })
  void app.whenReady().then(async () => {
    store = new ReaderStore(join(app.getPath('userData'), 'reader-state.json'))
    const marks = new MarkStore(join(app.getPath('userData'), 'pdf-marks'))
    await store.load()
    const monitor = new DocumentMonitor(
      (id) => store.inspect(id),
      (change) => {
        send('document-changed', change)
      },
    )
    const chatgpt = new ChatGPTConnection(app.getPath('userData'))
    let chatgptSignIn: AbortController | undefined
    let chatgptQuestion: { id: string; abort: AbortController } | undefined
    let disconnectingChatGPT = false
    const stopChatGPT = () => {
      chatgptSignIn?.abort()
      chatgptQuestion?.abort.abort()
    }
    app.on('will-quit', () => {
      monitor.stop()
      stopChatGPT()
    })
    const assetRoot = resolve(here, '../renderer')
    protocol.handle('app', async (request) => {
      try {
        const url = new URL(request.url)
        if (url.host !== 'reader') return new Response('Not found', { status: 404 })
        if (request.method !== 'GET' && request.method !== 'HEAD')
          return new Response('Method not allowed', { status: 405 })
        const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)
        const file = resolve(assetRoot, `.${pathname}`)
        const relation = relative(assetRoot, file)
        if (relation.startsWith('..') || relation.includes('\0'))
          return new Response('Forbidden', { status: 403 })
        const response = await net.fetch(pathToFileURL(file).toString())
        const headers = new Headers(response.headers)
        headers.set('Content-Security-Policy', productionCSP)
        return new Response(request.method === 'HEAD' ? null : response.body, {
          status: response.status,
          headers,
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    })
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    )

    session.defaultSession.setPermissionCheckHandler(() => false)

    const handle = <K extends keyof IpcRequests>(
      name: K,
      callback: (
        ...args: IpcRequests[K]['args']
      ) => IpcRequests[K]['result'] | Promise<IpcRequests[K]['result']>,
    ) => {
      ipcMain.handle(name, (event, ...args) => {
        const source = event.senderFrame?.url ?? ''
        const allowed =
          source === 'app://reader/index.html' ||
          Boolean(developmentURL && URL.parse(source)?.origin === new URL(developmentURL).origin)
        if (
          event.sender !== window?.webContents ||
          event.senderFrame !== window.webContents.mainFrame ||
          !allowed
        )
          throw new Error('Untrusted application request')
        validateArguments(name, args)
        return callback(...(args as IpcRequests[K]['args']))
      })
    }
    handle('bootstrap', async () => {
      rendererReady = false
      monitor.stop()
      const paths = pendingPaths.splice(0)
      const launchFiles = await openPaths(paths)
      return {
        recent: await store.recent(),
        launchFiles,
        session: safeMode ? { ...store.session, tabs: [], activeDocumentId: null } : store.session,
        systemDark: nativeTheme.shouldUseDarkColors,
        platform: process.platform,
        safeMode,
        compact,
      }
    })
    handle('renderer-ready', () => {
      rendererReady = true
      send('compact-mode', compact)
      void drainPaths()
    })
    handle('restart', (safe) => restart(safe))
    handle('set-compact', setCompact)
    handle('choose-files', async () => {
      const result = await dialog.showOpenDialog(window!, {
        title: 'Open papers',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
      })
      return result.canceled ? [] : openPaths(result.filePaths)
    })
    handle('open-sample', async () => {
      const path = join(app.getPath('userData'), 'Samples', 'Sample paper on PDF navigation.pdf')
      await writePrivateFile(path, await readFile(join(here, '../renderer/sample.pdf')))
      return openPaths([path])
    })
    handle('open-dropped', openPaths)
    handle('reopen', (id: string) => store.reopen(id))
    handle('read-document', async (id: string) => {
      const bytes = await store.read(id)
      const markKey = createHash('sha256').update(bytes).digest('hex')
      return { bytes, markKey }
    })
    handle('list-marks', (key) => marks.list(key))
    handle('save-mark', (key, mark) => marks.put(key, mark))
    handle('delete-mark', (key, id) => marks.remove(key, id))
    handle(
      'chatgpt-menu',
      () =>
        new Promise<boolean>((done) => {
          const owner = window
          if (!owner) return done(false)
          let ask = false
          Menu.buildFromTemplate([
            {
              label: 'Ask agent',
              click: () => {
                ask = true
              },
            },
            { type: 'separator' },
            { role: 'copy' },
          ]).popup({ window: owner, callback: () => done(ask) })
        }),
    )
    handle('chatgpt-session', () => chatgpt.session())
    handle('chatgpt-connect', async () => {
      if (chatgptSignIn || chatgptQuestion || disconnectingChatGPT)
        throw new Error('Another ChatGPT action is in progress.')
      const abort = new AbortController()
      chatgptSignIn = abort
      const timeout = AbortSignal.timeout(180_000)
      try {
        return await chatgpt.connect(AbortSignal.any([abort.signal, timeout]))
      } catch (reason) {
        if (abort.signal.aborted) throw new Error('ChatGPT sign-in cancelled.')
        if (timeout.aborted) throw new Error('ChatGPT sign-in timed out. Try again.')
        if (reason instanceof TypeError)
          throw new Error('Could not connect to ChatGPT. Check your internet connection.')
        throw reason
      } finally {
        chatgptSignIn = undefined
      }
    })
    handle('chatgpt-cancel-connect', () => {
      chatgptSignIn?.abort()
    })
    handle('chatgpt-disconnect', async () => {
      if (chatgptSignIn || chatgptQuestion || disconnectingChatGPT)
        throw new Error('Another ChatGPT action is in progress.')
      disconnectingChatGPT = true
      try {
        return await chatgpt.disconnect()
      } finally {
        disconnectingChatGPT = false
      }
    })
    handle('chatgpt-ask', async (question) => {
      if (chatgptQuestion || chatgptSignIn || disconnectingChatGPT)
        throw new Error('Another ChatGPT action is in progress.')
      const abort = new AbortController()
      const timeout = AbortSignal.timeout(240_000)
      const signal = AbortSignal.any([abort.signal, timeout])
      chatgptQuestion = { id: question.id, abort }
      try {
        const token = await chatgpt.accessToken(signal)
        await answerQuestion(question, token, store, signal, (text) => {
          if (!signal.aborted) send('chatgpt-answer', { id: question.id, text })
        })
      } catch (reason) {
        if (abort.signal.aborted) return
        if (timeout.aborted) throw new Error('ChatGPT took too long to answer. Try again.')
        if (reason instanceof TypeError)
          throw new Error('The connection to ChatGPT failed. Check your internet connection.')
        throw reason
      } finally {
        chatgptQuestion = undefined
      }
    })
    handle('chatgpt-stop', (id) => {
      if (chatgptQuestion?.id === id) chatgptQuestion.abort.abort()
    })
    handle('watch-documents', (documents) => monitor.setDocuments(documents))
    handle('save-session', (snapshot: unknown) => store.saveSession(snapshot))
    handle('ready-to-close', async (snapshot: unknown) => {
      await store.saveSession(snapshot)
      closing = true
      if (quitting) app.quit()
      else window?.close()
    })
    handle('clear-recent', (snapshot) => store.clearRecent(snapshot))
    handle('open-external', (value) => shell.openExternal(externalUrl(value)))
    handle('print', async () => {
      if (nativePrint) return { success: false, reason: 'A print job is already active.' }
      const job = Symbol('native print')
      nativePrint = job
      try {
        return await new Promise<{ success: boolean; reason?: string }>((resolvePrint) => {
          window!.webContents.print(
            { silent: false, printBackground: true },
            (success, failureReason) => resolvePrint({ success, reason: failureReason }),
          )
        })
      } finally {
        if (nativePrint === job) nativePrint = undefined
      }
    })
    handle('toggle-fullscreen', () => window?.setFullScreen(!window.isFullScreen()))

    const command = (value: AppCommand) => () => send('app-command', value)
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
        {
          label: 'File',
          submenu: [
            { label: 'Open PDF…', accelerator: 'CmdOrCtrl+O', click: command('open') },
            { label: 'Close tab', accelerator: 'CmdOrCtrl+W', click: command('close-tab') },
            { type: 'separator' },
            { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: command('print') },
            { type: 'separator' },
            { role: process.platform === 'darwin' ? 'close' : 'quit' },
          ],
        },
        { role: 'editMenu' },
        {
          label: 'View',
          submenu: [
            { label: 'Options…', accelerator: 'CmdOrCtrl+,', click: command('options') },
            {
              id: 'compact-mode',
              label: 'Compact layout',
              type: 'checkbox',
              checked: compact,
              click: (item) => setCompact(item.checked),
            },
            { type: 'separator' },
            { label: 'Find in paper', accelerator: 'CmdOrCtrl+F', click: command('find') },
            { label: 'Zoom in', accelerator: 'CmdOrCtrl+Plus', click: command('zoom-in') },
            { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: command('zoom-out') },
            { label: 'Fit width', accelerator: 'CmdOrCtrl+0', click: command('fit-width') },
            { label: 'Rotate clockwise', accelerator: 'CmdOrCtrl+R', click: command('rotate') },
            { label: 'Split view', accelerator: 'CmdOrCtrl+\\', click: command('split') },
            { type: 'separator' },
            { role: 'togglefullscreen' },
            { label: 'Reopen without restoring documents', click: () => restart(true) },
            ...(!app.isPackaged ? [{ role: 'toggleDevTools' as const }] : []),
          ],
        },
        {
          label: 'Window',
          submenu: [
            { label: 'Next tab', accelerator: 'Ctrl+Tab', click: command('next-tab') },
            {
              label: 'Previous tab',
              accelerator: 'Ctrl+Shift+Tab',
              click: command('previous-tab'),
            },
            { role: 'minimize' },
            { role: 'zoom' },
          ],
        },
      ]),
    )

    function restart(safe: boolean, replace = false) {
      safeMode = safe
      rendererReady = false
      nativePrint = undefined
      if (window && (replace || window.webContents.isCrashed())) {
        const previous = window
        createWindow()
        previous.destroy()
      } else window?.webContents.reload()
    }

    let recovering = false
    async function offerRecovery(unresponsive = false) {
      rendererReady = false
      nativePrint = undefined
      if (!window || recovering) return
      recovering = true
      try {
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning',
          title: 'Recover Margin PDF',
          message: unresponsive
            ? 'The reader is not responding.'
            : 'The reader stopped unexpectedly.',
          detail:
            'Reopen safely to start without restoring documents. Saved reading positions remain available.',
          buttons: unresponsive
            ? ['Reopen safely', 'Keep waiting', 'Close']
            : ['Reopen safely', 'Restore documents', 'Close'],
          defaultId: 0,
          cancelId: 2,
          noLink: true,
        })
        if (!window) return
        if (response === 0) restart(true, true)
        else if (response === 1 && !unresponsive) restart(false, true)
        else if (response === 2) {
          closing = true
          window.close()
        } else {
          rendererReady = true
          void drainPaths()
        }
      } finally {
        recovering = false
      }
    }

    function createWindow() {
      rendererReady = false
      closing = false
      window = new BrowserWindow({
        width: 1380,
        height: 920,
        minWidth: 760,
        minHeight: 560,
        show: false,
        title: 'Margin PDF',
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#171b22' : '#f4f5f7',
        autoHideMenuBar: process.platform !== 'darwin',
        icon: join(here, '../../resources/margin-pdf-icon.png'),
        webPreferences: {
          preload: join(here, '../preload/index.cjs'),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
          webviewTag: false,
          spellcheck: false,
        },
      })
      const createdWindow = window
      window.webContents.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) stopChatGPT()
      })
      window.once('closed', stopChatGPT)
      window.webContents.on('render-process-gone', (_event, details) => {
        stopChatGPT()
        if (window === createdWindow && details.reason !== 'clean-exit' && !closing)
          void offerRecovery()
      })
      window.on('unresponsive', () => {
        if (window === createdWindow) void offerRecovery(true)
      })
      window.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return
        const shortcut = zoomShortcut(
          {
            key: input.key,
            code: input.code,
            ctrlKey: input.control,
            metaKey: input.meta,
            altKey: input.alt,
            isComposing: input.isComposing,
          },
          process.platform,
        )
        if (!shortcut) return
        // Consume the key before menu/browser handling so each press zooms the PDF once.
        event.preventDefault()
        send('app-command', shortcut)
      })
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.on('will-frame-navigate', (event) => event.preventDefault())
      window.webContents.on('will-redirect', (event) => event.preventDefault())
      window.once('ready-to-show', () => window?.show())
      window.on('close', (event) => {
        if (!rendererReady || closing) return
        event.preventDefault()
        send('prepare-close', undefined)
        setTimeout(() => {
          if (window === createdWindow && !closing) {
            closing = true
            if (quitting) app.quit()
            else window.close()
          }
        }, 3000).unref()
      })
      window.on('closed', () => {
        if (window !== createdWindow) return
        monitor.stop()
        window = null
        rendererReady = false
      })
      if (developmentURL) void window.loadURL(developmentURL)
      else void window.loadURL('app://reader/index.html')
    }
    createWindow()
    nativeTheme.on('updated', () => send('system-theme', nativeTheme.shouldUseDarkColors))
    app.on('activate', () => {
      if (!window) createWindow()
      else window.show()
    })
  })
}
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
app.on('before-quit', () => {
  quitting = true
})
