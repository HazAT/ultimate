import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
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

export function isConfigPath(
  path: string,
  roots: { cwd: string; project: string; userHome: string },
) {
  const target = destination(path, roots.cwd)
  if (target === join(roots.project, '.gitignore')) return true
  return [roots.project, roots.userHome, homedir()].some((root) => {
    const [first, second, ...rest] = inside(root, target) ?? []
    if (first !== '.ultimate' || second === undefined) return false
    return !rest.length || !['extensions', 'projects'].includes(second)
  })
}

export const configPathRefusal = (path: string) =>
  `@ultimate writes configuration only: files in the project's or ~/.ultimate/ folder (settings, agent definitions, skills and their helper scripts, .ultimate/README.md), outside .ultimate/extensions/, and the project's .gitignore. ${path} is code or content: start a branch for it.`
