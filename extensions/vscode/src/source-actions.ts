import * as vscode from 'vscode'

export interface SourceLine {
  uri: vscode.Uri
  lineNumber: number
}

export class SourceCodeActions implements vscode.CodeActionProvider {
  // A navigation action, kept separate from quick fixes and actions applied on save.
  static readonly kind = vscode.CodeActionKind.Empty.append('marginPdf.showInPdf')

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const configuration = vscode.workspace.getConfiguration('marginPdf', document.uri)
    if (
      document.isClosed ||
      !vscode.workspace.isTrusted ||
      vscode.env.remoteName ||
      document.uri.scheme !== 'file' ||
      document.languageId !== 'latex' ||
      !configuration.get('showInPdfGutter', true) ||
      (context.only && !context.only.contains(SourceCodeActions.kind))
    )
      return []

    const line = range instanceof vscode.Selection ? range.active.line : range.start.line
    const source: SourceLine = { uri: document.uri, lineNumber: line + 1 }
    const action = new vscode.CodeAction('Show in PDF', SourceCodeActions.kind)
    action.command = {
      title: action.title,
      command: 'marginPdf.showInPdf',
      arguments: [source],
    }
    return [action]
  }
}

export function registerSourceActions(): vscode.Disposable {
  const register = () =>
    vscode.languages.registerCodeActionsProvider(
      { language: 'latex', scheme: 'file' },
      new SourceCodeActions(),
      { providedCodeActionKinds: [SourceCodeActions.kind] },
    )
  let provider = register()
  const refresh = () => {
    provider.dispose()
    provider = register()
  }
  const configuration = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('marginPdf.showInPdfGutter')) refresh()
  })
  const trust = vscode.workspace.onDidGrantWorkspaceTrust(refresh)
  return new vscode.Disposable(() => {
    configuration.dispose()
    trust.dispose()
    provider.dispose()
  })
}
