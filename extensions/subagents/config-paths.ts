import { basename } from 'node:path'

export function isConfigPath(path: string) {
  const parts = path.split('/')
  const at = parts.indexOf('.ultimate')
  return (at >= 0 && parts[at + 1] !== 'extensions') || basename(path) === '.gitignore'
}

export const configPathRefusal = (path: string) =>
  `@ultimate writes configuration only: files under a .ultimate/ folder (settings, agent definitions, skills and their helper scripts, .ultimate/README.md), outside .ultimate/extensions/, and a project's .gitignore. ${path} is code or content: start a branch for it.`
