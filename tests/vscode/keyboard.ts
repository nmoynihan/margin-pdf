// Send native input to the isolated test workbench. DOM events do not exercise
// VS Code's keybindings or the browser's default Ctrl+wheel zoom behavior.
export async function connectKeyboard() {
  const targets = (await (
    await fetch(`http://127.0.0.1:${process.env.MARGIN_VSCODE_DEBUG_PORT}/json`)
  ).json()) as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>
  const workbench = targets.find(
    (target) => target.type === 'page' && target.url.includes('/workbench.html'),
  )
  if (!workbench) throw new Error('The test workbench debugging target is unavailable.')
  const socket = new WebSocket(workbench.webSocketDebuggerUrl)
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener(
      'error',
      () => reject(new Error('Could not connect to test workbench.')),
      { once: true },
    )
  })
  let id = 0
  const send = (method: string, params: Record<string, unknown> = {}) => {
    const requestId = ++id
    return new Promise<{ result?: { value?: unknown } }>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer)
        socket.removeEventListener('message', listener)
      }
      const listener = (event: MessageEvent) => {
        const message = JSON.parse(String(event.data))
        if (message.id !== requestId) return
        finish()
        if (message.error) reject(new Error(message.error.message))
        else resolve(message.result)
      }
      const timer = setTimeout(() => {
        finish()
        reject(new Error(`Workbench request timed out: ${method}`))
      }, 5_000)
      socket.addEventListener('message', listener)
      socket.send(JSON.stringify({ id: requestId, method, params }))
    })
  }
  return {
    async sourceGutter(click = false) {
      const value = await send('Runtime.evaluate', {
        expression: `(() => {
          const item = [...document.querySelectorAll('.monaco-editor .glyph-margin-widgets [class*="lightbulb"]')]
            .find((item) => item.getBoundingClientRect().width > 0);
          const rect = item?.getBoundingClientRect();
          return {
            visible: !!rect,
            statusBar: [...document.querySelectorAll('.statusbar-item')].some((item) =>
              item.textContent.includes('Show in PDF') && item.getBoundingClientRect().width > 0),
            x: rect ? rect.left + rect.width / 2 : 0,
            y: rect ? rect.top + rect.height / 2 : 0,
            lineTops: [...document.querySelectorAll('.monaco-editor .view-lines .view-line')]
              .filter((line) => line.getBoundingClientRect().width > 0)
              .map((line) => line.getBoundingClientRect().top),
          };
        })()`,
        returnByValue: true,
      })
      const state = value.result?.value as {
        visible: boolean
        statusBar: boolean
        x: number
        y: number
        lineTops: number[]
      }
      if (click) {
        if (!state.visible) throw new Error('Source gutter lightbulb is unavailable.')
        const position = { x: state.x, y: state.y, button: 'left', clickCount: 1 }
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...position })
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...position })
      }
      return state
    },
    async sourceLens(click = false) {
      const value = await send('Runtime.evaluate', {
        expression: `(() => {
          const item = [...document.querySelectorAll('.codelens-decoration a')]
            .find((item) => item.textContent === 'Show in PDF' && item.getBoundingClientRect().width > 0);
          if (!item) return null;
          const rect = item.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`,
        returnByValue: true,
      })
      const position = value.result?.value as { x: number; y: number } | null
      if (!position) return false
      if (click) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position })
        await send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          ...position,
          button: 'left',
          clickCount: 1,
        })
        await send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          ...position,
          button: 'left',
          clickCount: 1,
        })
      }
      return true
    },
    async chooseSourceAction() {
      const value = await send('Runtime.evaluate', {
        expression: `(() => {
          const item = [...document.querySelectorAll('.action-widget .monaco-list-row')]
            .find((item) => item.textContent.includes('Show in PDF') && item.getBoundingClientRect().width > 0);
          if (!item) return null;
          const rect = item.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`,
        returnByValue: true,
      })
      const position = value.result?.value as { x: number; y: number } | null
      if (!position) return false
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position })
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        ...position,
        button: 'left',
        clickCount: 1,
      })
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        ...position,
        button: 'left',
        clickCount: 1,
      })
      return true
    },
    async press(key: string, code: string, virtualKey: number, shift = false, keypad = false) {
      const modifiers = (process.platform === 'darwin' ? 4 : 2) | (shift ? 8 : 0)
      const params = { key, code, windowsVirtualKeyCode: virtualKey, modifiers, isKeypad: keypad }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...params })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params })
    },
    async interfaceScale() {
      const value = await send('Runtime.evaluate', {
        expression: 'window.devicePixelRatio',
        returnByValue: true,
      })
      if (typeof value.result?.value !== 'number')
        throw new Error('Workbench scale is unavailable.')
      return value.result.value
    },
    async wheel(x: number, y: number, deltaY: number, ctrl = false) {
      const value = await send('Runtime.evaluate', {
        expression: `(() => {
          const frame = [...document.querySelectorAll('iframe')].find((frame) =>
            frame.src.startsWith('vscode-webview:') && frame.getBoundingClientRect().width > 0);
          if (!frame) return null;
          const rect = frame.getBoundingClientRect();
          return { left: rect.left, top: rect.top };
        })()`,
        returnByValue: true,
      })
      const rect = value.result?.value as { left: number; top: number } | undefined
      if (!rect) throw new Error('The test PDF webview is unavailable.')
      const position = { x: rect.left + x, y: rect.top + y }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position })
      await send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        ...position,
        deltaX: 0,
        deltaY,
        modifiers: ctrl ? 2 : 0,
      })
    },
    dispose: () => socket.close(),
  }
}
