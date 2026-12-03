import { statSync } from 'node:fs'
import { errnoCode } from './errors.shared.ts'

const unreadable = (error: unknown) => {
  const code = errnoCode(error)
  if (code === undefined) throw error
  return ['ENOENT', 'ENOTDIR'].includes(code) ? '-' : `!${code}`
}

export function signatureSync(paths: readonly string[]) {
  return paths
    .map((path) => {
      try {
        const found = statSync(path, { bigint: true })
        return `${found.ino}:${found.size}:${found.mtimeNs}`
      } catch (error) {
        return unreadable(error)
      }
    })
    .join(',')
}

export async function signature(paths: readonly string[]) {
  return signatureSync(paths)
}

export type FileMemoState<T> = {
  last?: { value: T; paths: readonly string[]; signature: string }
}

export function boundedMemoState<T>(
  states: Map<string, FileMemoState<T>>,
  key: string,
  limit = 64,
): FileMemoState<T> {
  const existing = states.get(key)
  if (existing) {
    states.delete(key)
    states.set(key, existing)
    return existing
  }
  if (states.size >= limit) states.delete(states.keys().next().value!)
  const created: FileMemoState<T> = {}
  states.set(key, created)
  return created
}

export function fileMemo<T>(
  source: {
    paths: () => Promise<readonly string[]>
    read: () => Promise<T>
    key?: () => string
  },
  state: FileMemoState<T> = {},
) {
  const sign = async (paths: readonly string[]) =>
    `${source.key?.() ?? ''}|${await signature(paths)}`
  return async (): Promise<T> => {
    const cached = state.last
    if (cached && (await sign(cached.paths)) === cached.signature) return cached.value
    const paths = await source.paths()
    const before = await sign(paths)
    const value = await source.read()
    const unchangedWhileRead = (await sign(paths)) === before
    state.last = unchangedWhileRead ? { value, paths, signature: before } : undefined
    return value
  }
}

export function syncFileMemo<T>(
  source: {
    paths: () => readonly string[]
    read: () => T
    key?: () => string
  },
  state: FileMemoState<T> = {},
) {
  const sign = (paths: readonly string[]) => `${source.key?.() ?? ''}|${signatureSync(paths)}`
  return (): T => {
    const cached = state.last
    if (cached && sign(cached.paths) === cached.signature) return cached.value
    const paths = source.paths()
    const before = sign(paths)
    const value = source.read()
    const unchangedWhileRead = sign(paths) === before
    state.last = unchangedWhileRead ? { value, paths, signature: before } : undefined
    return value
  }
}
