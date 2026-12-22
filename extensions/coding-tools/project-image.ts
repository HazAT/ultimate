import { readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { ignoring, isMissing } from '../../lib/errors.shared.ts'

const MAX_BYTES = 10 * 1024 * 1024

function imageType(bytes: Buffer) {
  const ascii = (from: number, to: number) => bytes.toString('latin1', from, to)
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (ascii(0, 4) === 'GIF8') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return undefined
}

export async function projectImage(path: string, projects: { root?: string; home: string }[]) {
  const real = await realpath(path).catch(ignoring(isMissing))
  if (!real) return null
  const roots = await Promise.all(
    projects
      .flatMap(({ root, home }) => [...(root ? [root] : []), join(home, 'worktrees')])
      .map((folder) => realpath(folder).catch(ignoring(isMissing))),
  )
  if (!roots.some((root) => root && real.startsWith(root + sep))) return null
  const info = await stat(real)
  if (!info.isFile() || info.size > MAX_BYTES) return null
  const bytes = await readFile(real)
  const type = imageType(bytes)
  return type ? `data:${type};base64,${bytes.toString('base64')}` : null
}
