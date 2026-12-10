import { statSync } from 'node:fs'
import type { BigIntStats } from 'node:fs'
import { stat } from 'node:fs/promises'
import { errnoCode } from './errors.shared.ts'

const stamp = (found: BigIntStats) => `${found.ino}:${found.size}:${found.mtimeNs}`

const unreadable = (error: unknown) => {
  const code = errnoCode(error)
  if (code === undefined) throw error
  return ['ENOENT', 'ENOTDIR'].includes(code) ? '-' : `!${code}`
}

export async function signature(paths: readonly string[]) {
  const stats = await Promise.all(
    paths.map((path) => stat(path, { bigint: true }).then(stamp, unreadable)),
  )
  return stats.join(',')
}

function signatureSync(paths: readonly string[]) {
  return paths
    .map((path) => {
      try {
        return stamp(statSync(path, { bigint: true }))
      } catch (error) {
        return unreadable(error)
      }
    })
    .join(',')
}

export type FileMemoState<T> = {
  last?: { value: T; paths: readonly string[]; signature: string }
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

export function fileMemoSync<T>(
  source: { paths: () => readonly string[]; read: () => T; key?: () => string },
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
