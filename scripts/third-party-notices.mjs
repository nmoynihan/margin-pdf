import { readdir, readFile, writeFile } from 'node:fs/promises'

const readerPackages = ['react', 'react-dom', 'scheduler', 'lucide-react', 'pdfjs-dist']

export async function writeThirdPartyNotices(path, additionalPackages = []) {
  const notices = []
  for (const name of [...readerPackages, ...additionalPackages]) {
    const root = `node_modules/${name}`
    const files = await readdir(root)
    const license = files.find((file) => /^licen[cs]e(?:\.|$)/i.test(file))
    if (!license) throw new Error(`Missing license for bundled dependency ${name}`)
    notices.push(`${name}\n${await readFile(`${root}/${license}`, 'utf8')}`)
  }
  await writeFile(path, notices.join('\n\n----------------\n\n'))
}
