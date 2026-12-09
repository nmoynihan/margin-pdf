import * as vscode from 'vscode'
import type { SourceLine } from './source-actions'

export class SourceCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeCodeLenses = this.changed.event
  private readonly listeners: vscode.Disposable[]
  private cursor?: string

  constructor() {
    this.cursor = this.cursorKey()
    this.listeners = [
      vscode.window.onDidChangeActiveTextEditor(() => this.updateCursor()),
      vscode.window.onDidChangeTextEditorSelection((event) => {
        if (event.textEditor === vscode.window.activeTextEditor) this.updateCursor()
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document === vscode.window.activeTextEditor?.document) this.changed.fire()
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (
          event.affectsConfiguration('marginPdf.showInPdfCodeLens') ||
          event.affectsConfiguration('editor.codeLens')
        )
          this.changed.fire()
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.changed.fire()),
    ]
  }

  private cursorKey() {
    const editor = vscode.window.activeTextEditor
    return editor && `${editor.document.uri.toString()}:${editor.selection.active.line}`
  }

  private updateCursor() {
    const cursor = this.cursorKey()
    if (cursor === this.cursor) return
    this.cursor = cursor
    this.changed.fire()
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const editor = vscode.window.activeTextEditor
    if (
      document.isClosed ||
      !vscode.workspace.isTrusted ||
      vscode.env.remoteName ||
      document.uri.scheme !== 'file' ||
      document.languageId !== 'latex' ||
      editor?.document !== document ||
      !vscode.workspace.getConfiguration('marginPdf', document).get('showInPdfCodeLens', false) ||
      !vscode.workspace.getConfiguration('editor', document).get('codeLens', true)
    )
      return []

    const line = editor.selection.active.line
    const source: SourceLine = { uri: document.uri, lineNumber: line + 1 }
    return [
      new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
        title: 'Show in PDF',
        tooltip: 'Reveal this line in the compiled PDF',
        command: 'marginPdf.showInPdf',
        arguments: [source],
      }),
    ]
  }

  dispose() {
    for (const listener of this.listeners) listener.dispose()
    this.changed.dispose()
  }
}
