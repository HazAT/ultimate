import { isAbsolute, join, relative, resolve } from 'node:path'

export function isConfigPath(path: string, roots: { project: string; userHome: string }) {
  const named = path.replace(/^@/, '')
  const target = named.startsWith('~/')
    ? join(roots.userHome, named.slice(2))
    : resolve(roots.project, named)
  return [roots.project, roots.userHome].some((root) => {
    const inside = relative(root, target)
    if (inside === '.gitignore') return true
    const [first, second] = inside.split('/')
    return (
      !isAbsolute(inside) &&
      !inside.startsWith('..') &&
      first === '.ultimate' &&
      second !== undefined &&
      !['extensions', 'projects'].includes(second)
    )
  })
}

export const configPathRefusal = (path: string) =>
  `@ultimate writes configuration only: files in the project's or ~/.ultimate/ folder (settings, agent definitions, skills and their helper scripts, .ultimate/README.md), outside .ultimate/extensions/, and the project's .gitignore. ${path} is code or content: start a branch for it.`
