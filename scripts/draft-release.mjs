import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, mkdir, copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const tag = process.env.GITHUB_REF_NAME
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '') || process.env.GITHUB_REF_TYPE !== 'tag')
  throw new Error('Draft release creation requires a version-tag workflow.')
const version = tag.slice(1)
const packages = {
  'margin-pdf-chrome': [`margin-pdf-chrome-${version}.zip`],
  'margin-pdf-vscode': [`margin-pdf-reader-${version}.vsix`],
  'margin-pdf-win': [`Margin.PDF.Setup.${version}.exe`],
  'margin-pdf-mac': [`Margin.PDF-${version}.dmg`, `Margin.PDF-${version}-arm64.dmg`],
  'margin-pdf-linux': [
    `Margin.PDF-${version}.AppImage`,
    `margin-pdf_${version}_amd64.deb`,
    `margin-pdf-${version}-1-x86_64.pkg.tar.zst`,
  ],
}
const assets = new Map()
async function collect(directory, missing) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) await collect(path, missing)
    else if (/\.(AppImage|deb|pkg\.tar\.zst|exe|dmg|vsix|zip)$/.test(entry.name)) {
      // Use the same name in the checksum file and on GitHub.
      const name = entry.name.replaceAll(' ', '.')
      if (!entry.isFile() || !missing.delete(name))
        throw new Error(`Unexpected release package: ${path}`)
      assets.set(name, path)
    }
  }
}
for (const [group, expected] of Object.entries(packages)) {
  const missing = new Set(expected)
  await collect(join('release-artifacts', group), missing)
  if (missing.size) throw new Error(`Missing release packages: ${[...missing].join(', ')}`)
}
const names = [...assets.keys()].sort()
await mkdir('release-upload', { recursive: true })
const checksums = []
for (const name of names) {
  const destination = join('release-upload', name)
  await copyFile(assets.get(name), destination)
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(destination)) digest.update(chunk)
  checksums.push(`${digest.digest('hex')}  ${name}`)
}
await writeFile('release-upload/SHA256SUMS', checksums.join('\n') + '\n')
if (process.argv.includes('--dry-run')) {
  console.log(`Prepared ${assets.size} release packages and SHA256SUMS without uploading.`)
  process.exit(0)
}
const gh = (args) => execFileSync('gh', args, { stdio: 'inherit' })
gh([
  'release',
  'create',
  tag,
  '--draft',
  '--verify-tag',
  '--title',
  `Margin PDF ${tag}`,
  '--notes-file',
  'CHANGELOG.md',
])
gh([
  'release',
  'upload',
  tag,
  ...names.map((name) => join('release-upload', name)),
  'release-upload/SHA256SUMS',
])
