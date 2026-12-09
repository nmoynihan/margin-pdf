import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { readRegularFile } from '../../../src/shared/local-file'

const MAX_SOURCE_BYTES = 8 * 1024 * 1024

export const isFile = (path: string) =>
  stat(path).then(
    (info) => info.isFile(),
    () => false,
  )

export function isWithin(directory: string, path: string) {
  const relation = relative(directory, path)
  return relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation)
}

export async function sourceRoot(path: string, projectRoots?: string[]) {
  let source = await realpath(path)
  const roots = projectRoots ?? [dirname(source)]
  const seen = new Set<string>()
  for (let i = 0; i < 16; i++) {
    if (seen.has(source)) throw new Error('The TeX root directives contain a cycle.')
    seen.add(source)
    const contents = (
      await readRegularFile(source, {
        maxBytes: MAX_SOURCE_BYTES,
        oversized: 'The TeX source is too large to scan for a root directive.',
        canonicalPath: true,
      })
    ).toString('utf8')
    const directive = /^[ \t]*%[ \t]*![ \t]*tex[ \t]+root[ \t]*=[ \t]*([^\r\n]+)/im.exec(contents)
    if (!directive) return source
    const next = resolve(dirname(source), directive[1].trim().replace(/^['"]|['"]$/g, ''))
    if (!roots.some((root) => isWithin(root, next)))
      throw new Error('The TeX root directive points outside the source project.')
    source = await realpath(next)
    if (!roots.some((root) => isWithin(root, source)))
      throw new Error('The TeX root directive points outside the source project.')
  }
  throw new Error('Too many nested TeX root directives.')
}

export function conventionalPdf(root: string, outDir: string) {
  const stem = basename(root, extname(root))
  const expanded = outDir
    .replaceAll('%DIR%', dirname(root))
    .replaceAll('%DOCFILE%', stem)
    .replaceAll('%DOC%', root.slice(0, -extname(root).length))
  if (/%[A-Z]+%/.test(expanded)) return undefined
  return resolve(dirname(root), expanded, `${stem}.pdf`)
}

export async function resolveInput(input: string, cwd: string, pdf: string, workspaces: string[]) {
  const roots = [cwd, ...workspaces]
  const candidates = [resolve(cwd, input)]
  if (!isAbsolute(input)) {
    let directory = dirname(pdf)
    for (let i = 0; i < 10; i++) {
      candidates.push(resolve(directory, input))
      const parent = dirname(directory)
      if (parent === directory) break
      directory = parent
    }
    candidates.push(...workspaces.map((folder) => resolve(folder, input)))
  }
  for (const path of new Set(candidates)) {
    if (!roots.some((root) => isWithin(root, path))) continue
    const candidate = await realpath(path).catch(() => undefined)
    if (!candidate || !roots.some((root) => isWithin(root, candidate))) continue
    const info = await stat(candidate).catch(() => undefined)
    if (info?.isFile() && info.size <= MAX_SOURCE_BYTES) return candidate
  }
  throw new Error('The source file reported by SyncTeX is unavailable in this project.')
}
