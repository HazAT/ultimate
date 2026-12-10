import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function destination(path: string, cwd: string) {
  const named = path.replace(/^@/, '')
  if (named === '~' || named.startsWith('~/')) return join(homedir(), named.slice(1))
  if (named.startsWith('file://')) return fileURLToPath(named)
  return resolve(cwd, named)
}

const inside = (root: string, target: string) => {
  const rest = relative(root, target)
  return rest && !rest.startsWith('..') && !rest.startsWith('/') ? rest.split('/') : undefined
}

function withLinksResolved(path: string): string {
  if (existsSync(path)) return realpathSync.native(path)
  const parent = dirname(path)
  return parent === path ? path : join(withLinksResolved(parent), basename(path))
}

export function isConfigPath(
  path: string,
  roots: { cwd: string; project: string; userHome: string },
) {
  const target = destination(path, roots.cwd)
  if (target === join(roots.project, '.gitignore')) return true
  return [roots.project, roots.userHome].some((root) => {
    const [first, second, ...rest] = inside(root, target) ?? []
    if (first !== '.ultimate' || second === undefined) return false
    return !rest.length || !['extensions', 'projects'].includes(second)
  })
}

export function isInWriteRoot(path: string, writeRoots: readonly string[], cwd: string) {
  const target = withLinksResolved(destination(path, cwd))
  return writeRoots.some(
    (root) => inside(withLinksResolved(destination(root, cwd)), target) !== undefined,
  )
}

export function writeRootsSetting(settings: Record<string, unknown>): string[] {
  const subagents = settings.subagents
  if (subagents === undefined) return []
  if (!subagents || typeof subagents !== 'object' || Array.isArray(subagents))
    throw new Error('subagents must be a JSON object')
  const roots = (subagents as Record<string, unknown>).writeRoots
  if (roots === undefined) return []
  if (!Array.isArray(roots) || roots.some((root) => typeof root !== 'string' || !root))
    throw new Error('subagents.writeRoots must be an array of folder paths')
  return roots as string[]
}

export const configPathRefusal = (
  path: string,
  roots: { project: string; userHome: string },
  writeRoots: readonly string[] = [],
) =>
  `@ultimate writes configuration only: files in ${join(roots.project, '.ultimate')}/ or ${join(roots.userHome, '.ultimate')}/ (settings, agent definitions, skills and their helper scripts, .ultimate/README.md), outside their extensions/, and ${join(roots.project, '.gitignore')}${writeRoots.length ? `, plus the folders the user allows: ${writeRoots.join(', ')}` : ''}. ${path} is outside them: write configuration there, and start a branch for code or content.`
