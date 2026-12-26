import { randomUUID } from 'node:crypto'
import { lstat, readFile, realpath, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { JsonObject } from '@earendil-works/pi-durable'
import { exec } from '../../lib/exec.ts'
import { git, slowGitTimeoutMs } from '../../lib/git.ts'
import { ignoring, isMissing, overshadowed } from '../../lib/errors.shared.ts'

const configuredCommandTimeoutMs = 300_000

function layout(settings: JsonObject) {
  const worktree =
    (settings as { isolates?: { worktree?: Record<string, unknown> } }).isolates?.worktree ?? {}
  const read = (key: 'path' | 'add' | 'remove') => {
    const value = worktree[key]
    if (value !== undefined && typeof value !== 'string')
      throw new Error(`isolates.worktree.${key} must be a string`)
    return value
  }
  return { path: read('path'), add: read('add'), remove: read('remove') }
}

export const treeName = (branch: string) => `ult-${branch.replace(/^ultimate\//, '')}`

export async function treePath(settings: JsonObject, name: string) {
  const template = layout(settings).path
  if (template === undefined) return undefined
  const checkoutPathsWouldCollide = !template.includes('{name}')
  if (checkoutPathsWouldCollide)
    throw new Error(`isolates.worktree.path must contain {name}: ${template}`)
  const filled = template.replaceAll('{name}', name)
  const path = filled.startsWith('~/') ? join(homedir(), filled.slice(2)) : filled
  if (!isAbsolute(path))
    throw new Error(`isolates.worktree.path must be absolute or start with ~/: ${template}`)
  return resolveExistingAncestorSymlinks(path)
}
async function resolveExistingAncestorSymlinks(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (!isMissing(error) || dirname(path) === path) throw error
    return join(await resolveExistingAncestorSymlinks(dirname(path)), basename(path))
  }
}

const shellWord = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

async function command(
  key: 'add' | 'remove',
  template: string,
  source: string,
  name: string,
  path: string,
) {
  const line = template.replaceAll('{name}', shellWord(name)).replaceAll('{path}', shellWord(path))
  await exec('sh', ['-c', line], {
    cwd: source,
    timeout: configuredCommandTimeoutMs,
    maxBuffer: 1024 * 1024,
  }).catch((error: Error & { stdout?: string; stderr?: string }) => {
    throw new Error(
      `isolates.worktree.${key} failed: ${`${error.stdout ?? ''}${error.stderr ?? ''}${error.message}`.slice(-4000)}`,
      { cause: error },
    )
  })
}

export const hasAddCommand = (settings: JsonObject) => layout(settings).add !== undefined

export type ListedWorktree = { path: string; branch?: string }

export async function listWorktrees(cwd: string): Promise<ListedWorktree[]> {
  return (await git(cwd, 'worktree', 'list', '--porcelain'))
    .split('\n\n')
    .filter(Boolean)
    .map((entry) => {
      const lines = entry.split('\n')
      const path = lines.find((line) => line.startsWith('worktree '))!.slice('worktree '.length)
      const branch = lines
        .find((line) => line.startsWith('branch refs/heads/'))
        ?.slice('branch refs/heads/'.length)
      return branch === undefined ? { path } : { path, branch }
    })
}

async function listed(source: string, path: string) {
  return (await listWorktrees(source)).some((tree) => tree.path === path)
}

export async function addCheckout(
  settings: JsonObject,
  source: string,
  path: string,
  name: string,
  checkout: string[],
) {
  const { add } = layout(settings)
  if (add === undefined) {
    const checkoutFlags = checkout.slice(0, -1)
    const commitish = checkout.at(-1)!
    await git(
      { cwd: source, timeout: slowGitTimeoutMs },
      'worktree',
      'add',
      ...checkoutFlags,
      path,
      commitish,
    )
    return
  }
  try {
    await command('add', add, source, name, path)
    if (!(await listed(source, path)))
      throw new Error(`isolates.worktree.add left no worktree of ${source} at ${path}`)
    await git({ cwd: path, timeout: slowGitTimeoutMs }, 'checkout', '-q', ...checkout)
  } catch (error) {
    await clearCheckout(source, path).catch(overshadowed)
    throw error
  }
}

export async function clearCheckout(source: string, pathReservedByPreparation: string) {
  if (await listed(source, pathReservedByPreparation))
    await git(source, 'worktree', 'remove', '--force', '--force', pathReservedByPreparation)
  await rm(pathReservedByPreparation, { recursive: true, force: true })
  await git(source, 'worktree', 'prune')
}

export async function removeCheckout(
  settings: JsonObject,
  source: string,
  path: string,
  name: string,
) {
  const { remove } = layout(settings)
  if (remove === undefined) {
    await git(source, 'worktree', 'remove', path)
    return
  }
  if (await git(path, 'status', '--porcelain', '--untracked-files=all'))
    throw new Error(
      `'${path}' contains modified or untracked files; isolates.worktree.remove was not run`,
    )
  await command('remove', remove, source, name, path)
  if (await listed(source, path))
    throw new Error(`isolates.worktree.remove left ${path} registered as a worktree of ${source}`)
}

export const TRASH_PREFIX = '.ultimate-trash-'

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    (error: unknown) => ignoring(isMissing)(error) ?? false,
  )

const has = (lines: string[], word: string) => lines.some((line) => line.startsWith(word))

async function detachable(source: string, path: string, id: string, directory: string) {
  const root = await realpath(directory).catch(ignoring(isMissing))
  const resolved = await realpath(path).catch(ignoring(isMissing))
  if (root === undefined || resolved === undefined) return undefined
  if (resolved !== join(root, id) || resolved === (await realpath(source))) return undefined
  const gitFile = await lstat(join(resolved, '.git')).catch(ignoring(isMissing))
  if (!gitFile?.isFile()) return undefined
  const common = await realpath(resolve(source, await git(source, 'rev-parse', '--git-common-dir')))
  const gitDir = await realpath(resolve(resolved, await git(resolved, 'rev-parse', '--git-dir')))
  if (dirname(gitDir) !== join(common, 'worktrees')) return undefined
  const backlink = await readFile(join(gitDir, 'gitdir'), 'utf8')
    .then((text) => realpath(resolve(gitDir, text.trim())))
    .catch(ignoring(isMissing))
  if (backlink !== (await realpath(join(resolved, '.git')))) return undefined
  const blocks = (await git(source, 'worktree', 'list', '--porcelain'))
    .split('\n\n')
    .filter(Boolean)
    .map((block) => block.split('\n'))
  const ours = blocks.find((lines) => lines.includes(`worktree ${resolved}`))
  if (ours === undefined || has(ours, 'locked')) return undefined
  const modules = resolve(resolved, await git(resolved, 'rev-parse', '--git-path', 'modules'))
  if ((await exists(modules)) || (await exists(join(resolved, '.gitmodules')))) return undefined
  if (await git(resolved, 'submodule', 'status')) return undefined
  if (await git(resolved, 'status', '--porcelain', '--untracked-files=all')) return undefined
  return resolved
}

export async function detachCheckout(
  settings: JsonObject,
  source: string,
  path: string,
  id: string,
  home: string,
): Promise<string | undefined> {
  const { add, path: template, remove } = layout(settings)
  if (add !== undefined || template !== undefined || remove !== undefined) return undefined
  const resolved = await detachable(source, path, id, join(home, 'worktrees'))
  if (resolved === undefined) return undefined
  const trash = join(dirname(resolved), `${TRASH_PREFIX}${id}-${randomUUID()}`)
  await rename(resolved, trash)
  try {
    await git(source, 'worktree', 'remove', resolved)
    if (await listed(source, resolved))
      throw new Error(
        `Worktree ${resolved} is still registered after removal; the directory was restored. Check permissions on its Git administrative directory before retrying.`,
      )
  } catch (removeError) {
    try {
      await rename(trash, resolved)
    } catch (restoreError) {
      throw new Error(
        `Failed to remove discarded worktree (${removeError instanceof Error ? removeError.message : String(removeError)}) and could not restore ${trash} to ${resolved}. Remove ${trash} and run git worktree remove --force on the registered path manually.`,
        { cause: restoreError },
      )
    }
    throw removeError
  }
  return trash
}
