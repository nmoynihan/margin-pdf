import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { basename, delimiter, extname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { PdfPoint, SyncTarget } from '../../../src/shared/reader-host'
import { TaskGate } from '../../../src/shared/limits'

const execute = promisify(execFile)
const commands = new TaskGate(1)
const numeric = (value: string | undefined) => (value ? Number(value) : NaN)
const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0

export function records(output: string): Array<Record<string, string>> {
  const result: Array<Record<string, string>> = []
  let record: Record<string, string> | undefined
  let inside = false
  for (const line of output.split(/\r?\n/)) {
    if (line.trim() === 'SyncTeX result begin') {
      inside = true
      continue
    }
    if (line.trim() === 'SyncTeX result end') break
    if (!inside) continue
    const match = /^([A-Za-z]+):(.*)$/.exec(line)
    if (!match) continue
    if (!record || match[1] === 'Output') {
      record = {}
      result.push(record)
    }
    record[match[1]] = match[2].trim()
  }
  return result
}

export function parseForward(output: string): Omit<SyncTarget, 'requestId'> {
  const record = records(output).find(
    (r) =>
      positiveInteger(numeric(r.Page)) &&
      Number.isFinite(numeric(r.x)) &&
      Number.isFinite(numeric(r.y)),
  )
  if (!record)
    throw new Error(
      'No matching PDF location. Rebuild with -synctex=1, or associate this source with the correct PDF.',
    )
  const valueOr = (value: string | undefined, fallback: number) => {
    const number = numeric(value)
    return Number.isFinite(number) ? number : fallback
  }
  const height = Math.abs(valueOr(record.H, 10)) || 10
  const width = Math.abs(valueOr(record.W, 12)) || 12
  return {
    page: Number(record.Page),
    x: valueOr(record.h, Number(record.x)),
    y: valueOr(record.v, Number(record.y) + height) - height,
    width,
    height,
  }
}

export function parseReverse(output: string) {
  const record = records(output).find((r) => r.Input && positiveInteger(numeric(r.Line)))
  if (!record) throw new Error('No matching source location. Rebuild the project with -synctex=1.')
  return {
    input: record.Input,
    line: Number(record.Line),
    column: positiveInteger(numeric(record.Column)) ? Number(record.Column) : 0,
  }
}

export interface SyncOptions {
  executable: string
  cwd: string
  directory?: string
  signal?: AbortSignal
}

async function executablePath(executable: string) {
  const windows = process.platform === 'win32'
  const name = windows && !extname(executable) ? `${executable}.exe` : executable
  // Resolve against absolute PATH entries before changing to the project cwd.
  const candidates = isAbsolute(name)
    ? [name]
    : basename(name) === name && name
      ? (process.env.PATH ?? '')
          .split(delimiter)
          .filter(isAbsolute)
          .map((dir) => join(dir, name))
      : []
  for (const path of candidates) {
    if (windows && extname(path).toLowerCase() !== '.exe') continue
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch {
      // Keep searching PATH.
    }
  }
  throw new Error('SyncTeX was not found. Install a TeX distribution or set marginPdf.synctexPath.')
}

async function run(options: SyncOptions, args: string[]) {
  const release = await commands.acquire(options.signal)
  try {
    const path = await executablePath(options.executable)
    options.signal?.throwIfAborted()
    const { stdout } = await execute(
      path,
      [...args, ...(options.directory ? ['-d', options.directory] : [])],
      {
        cwd: options.cwd,
        timeout: 10_000,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        signal: options.signal,
        // The CLI otherwise executes these environment-provided commands implicitly.
        env: { ...process.env, SYNCTEX_EDITOR: '', SYNCTEX_VIEWER: '' },
      },
    ).catch((reason: NodeJS.ErrnoException & { killed?: boolean }) => {
      options.signal?.throwIfAborted()
      throw new Error(
        reason.killed
          ? 'SyncTeX timed out. Try again after the build finishes.'
          : 'SyncTeX could not read the mapping. Rebuild with -synctex=1 and check marginPdf.synctexDirectory.',
      )
    })
    return stdout
  } finally {
    release()
  }
}

export async function forward(
  options: SyncOptions,
  pdf: string,
  source: string,
  line: number,
  column: number,
) {
  return parseForward(await run(options, ['view', '-i', `${line}:${column}:${source}`, '-o', pdf]))
}

export async function reverse(options: SyncOptions, pdf: string, point: PdfPoint) {
  return parseReverse(
    await run(options, ['edit', '-o', `${point.page}:${point.x}:${point.y}:${pdf}`]),
  )
}
