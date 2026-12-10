import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { ignoring, isMissing } from './errors.shared.ts'
import { exec } from './exec.ts'
import { git } from './git.ts'
import { acquireLock } from './lock.ts'

const read = (path: string) => readFile(path, 'utf8').catch(ignoring(isMissing))

export async function installOwed(root: string) {
  const wanted = await read(join(root, 'pnpm-lock.yaml'))
  return wanted !== undefined && wanted !== (await read(join(root, 'node_modules/.pnpm/lock.yaml')))
}

export const installedSince = (root: string, processStartedAtMs: number) =>
  stat(join(root, 'node_modules/.pnpm/lock.yaml')).then(
    (info) => info.mtimeMs > processStartedAtMs,
    () => false,
  )

export const installPackages = (root: string) =>
  exec('pnpm', ['install', '--frozen-lockfile'], { cwd: root, timeout: 10 * 60_000 })

export async function cloneWideUpdateLock(root: string) {
  const path = await git(root, 'rev-parse', '--git-path', 'ultimate-update.lock')
  return isAbsolute(path) ? path : join(root, path)
}

export async function installOwedPackages(root: string) {
  const lock = await acquireLock(await cloneWideUpdateLock(root), { pid: process.pid }, 10 * 60_000)
  try {
    if (!(await installOwed(root))) return false
    await installPackages(root)
    return true
  } finally {
    await lock.close()
  }
}
