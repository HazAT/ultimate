import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getAgentDir } from '@earendil-works/pi-coding-agent'

const sourceOf = (entry: unknown) => {
  if (typeof entry === 'string') return entry
  if (entry && typeof entry === 'object' && 'source' in entry && typeof entry.source === 'string')
    return entry.source
  return undefined
}

const rootOf = (source: string) => {
  if (source.startsWith('npm:')) {
    const spec = source.slice('npm:'.length)
    const version = spec.lastIndexOf('@')
    return join(getAgentDir(), 'npm', 'node_modules', version > 0 ? spec.slice(0, version) : spec)
  }
  if (/^(git|https?|ssh):|^git@/.test(source)) return undefined
  return resolve(getAgentDir(), source)
}

export const readPackageJson = (root: string): Record<string, unknown> | undefined => {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {
    return undefined
  }
}

export function piPackage(packages: readonly unknown[], name: string) {
  for (const entry of packages) {
    const source = sourceOf(entry)
    const root = source && rootOf(source)
    if (root && readPackageJson(root)?.name === name) return root
  }
  return undefined
}
