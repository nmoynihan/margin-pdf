import { beforeEach, expect, it, vi } from 'vitest'
import type * as vscode from 'vscode'

const state = vi.hoisted(() => ({
  trusted: true,
  remote: undefined as string | undefined,
  config: new Map<string, boolean>(),
}))

vi.mock('vscode', () => {
  class CodeActionKind {
    static readonly Empty = new CodeActionKind('')
    constructor(public value: string) {}
    append(part: string): CodeActionKind {
      return new CodeActionKind(this.value ? `${this.value}.${part}` : part)
    }
    contains(other: vscode.CodeActionKind) {
      return !this.value || this.value === other.value || other.value.startsWith(`${this.value}.`)
    }
  }
  return {
    workspace: {
      get isTrusted() {
        return state.trusted
      },
      getConfiguration: () => ({
        get: (key: string, fallback: boolean) => state.config.get(key) ?? fallback,
      }),
    },
    env: {
      get remoteName() {
        return state.remote
      },
    },
    CodeActionKind,
    CodeAction: class {
      constructor(
        public title: string,
        public kind: vscode.CodeActionKind,
      ) {}
    },
    Selection: class {
      start: vscode.Position
      active: vscode.Position
      constructor(
        anchorLine: number,
        _anchorCharacter: number,
        activeLine: number,
        activeCharacter: number,
      ) {
        this.start = { line: Math.min(anchorLine, activeLine), character: 0 } as vscode.Position
        this.active = { line: activeLine, character: activeCharacter } as vscode.Position
      }
    },
  }
})

import * as api from 'vscode'
import { SourceCodeActions } from '../../extensions/vscode/src/source-actions'

const document = () =>
  ({
    uri: { scheme: 'file', toString: () => 'file:///project/chapter.tex' },
    languageId: 'latex',
    isClosed: false,
  }) as vscode.TextDocument
const range = { start: { line: 8, character: 12 } } as vscode.Range
const context: vscode.CodeActionContext = { diagnostics: [], triggerKind: 2, only: undefined }

beforeEach(() => {
  state.trusted = true
  state.remote = undefined
  state.config.clear()
})

it('offers navigation for the requested line without source edits or diagnostic fixes', () => {
  const doc = document()
  const [action] = new SourceCodeActions().provideCodeActions(doc, range, context)
  expect(action.title).toBe('Show in PDF')
  expect(action.command).toEqual({
    title: action.title,
    command: 'marginPdf.showInPdf',
    arguments: [{ uri: doc.uri, lineNumber: 9 }],
  })
  expect(action.edit).toBeUndefined()
  expect(action.diagnostics).toBeUndefined()
  expect(action.isPreferred).toBeUndefined()
})

it('uses the active end of a reversed selection', () => {
  const selection = new api.Selection(8, 0, 2, 0)
  const [action] = new SourceCodeActions().provideCodeActions(document(), selection, context)
  expect(action.command?.arguments?.[0].lineNumber).toBe(3)
})

it('hides outside trusted local LaTeX documents and respects visibility preferences', () => {
  const provider = new SourceCodeActions()
  const doc = document()
  const hidden = () => expect(provider.provideCodeActions(doc, range, context)).toEqual([])
  state.trusted = false
  hidden()
  state.trusted = true
  state.remote = 'ssh-remote'
  hidden()
  state.remote = undefined
  state.config.set('showInPdfGutter', false)
  hidden()
  state.config.delete('showInPdfGutter')
  Object.assign(doc, { languageId: 'plaintext' })
  hidden()
  Object.assign(doc, { languageId: 'latex', isClosed: true })
  hidden()
  Object.assign(doc, { isClosed: false })
  Object.assign(doc.uri, { scheme: 'untitled' })
  hidden()
})

it('offers the gutter action independently of the optional CodeLens row', () => {
  const provider = new SourceCodeActions()
  for (const enabled of [false, true]) {
    state.config.set('showInPdfCodeLens', enabled)
    expect(provider.provideCodeActions(document(), range, context)).toHaveLength(1)
  }
})

it('does not run as a quick fix, refactoring or source action on save', () => {
  const provider = new SourceCodeActions()
  for (const value of ['quickfix', 'refactor', 'source', 'source.fixAll']) {
    expect(
      provider.provideCodeActions(document(), range, {
        ...context,
        only: api.CodeActionKind.Empty.append(value),
      }),
    ).toEqual([])
  }
  expect(
    provider.provideCodeActions(document(), range, {
      ...context,
      only: SourceCodeActions.kind,
    }),
  ).toHaveLength(1)
})
