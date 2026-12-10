import { realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { exec } from './exec.ts'
import { ignoring, isExitCode, isMissing, meansNone } from './errors.shared.ts'

export type GitOptions = { cwd: string; timeout?: number; maxBuffer?: number; signal?: AbortSignal }

export const slowGitTimeoutMs = 300_000

export async function git(cwd: string | GitOptions, ...args: string[]) {
  const { timeout = 30000, ...options } = typeof cwd === 'string' ? { cwd } : cwd
  const { stdout } = await exec('git', args, { maxBuffer: 1024 * 1024, ...options, timeout }).catch(
    (error: Error & { killed?: boolean }) => {
      if (!error.killed) throw error
      throw new Error(
        `git ${args[0]} timed out after ${timeout / 1000} s in ${options.cwd}; run it there by hand to see how long it takes`,
        { cause: error },
      )
    },
  )
  return stdout.trim()
}

export const contains = (cwd: string, ancestor: string, descendant: string, signal?: AbortSignal) =>
  git({ cwd, signal }, 'merge-base', '--is-ancestor', ancestor, descendant).then(
    () => true,
    (error: unknown) => {
      if (signal?.aborted) throw error
      return false
    },
  )

export async function refFiles(cwd: string, branch?: string) {
  const [gitDir, common] = (
    await git(cwd, 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir')
  ).split('\n')
  const ref = branch
    ? `refs/heads/${branch}`
    : await git(cwd, 'symbolic-ref', '--quiet', 'HEAD').catch(meansNone)
  return [join(gitDir, 'HEAD'), join(common, 'packed-refs'), ...(ref ? [join(common, ref)] : [])]
}

export async function inWorkTree(cwd: string): Promise<boolean> {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (await stat(join(dir, '.git')).then(() => true, ignoring(isMissing))) return true
    if (dirname(dir) === dir) return false
  }
}

export const noRepository = 'Isolation needs a Git repository'
export const noCommit = 'Isolation needs a first commit'

export async function isolatable(
  cwd: string,
): Promise<{ source: string; target: string } | { reason: string }> {
  const top = await git(cwd, 'rev-parse', '--show-toplevel').catch(meansNone)
  if (!top) return { reason: noRepository }
  const source = await realpath(top)
  const target = await git(source, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch(
    ignoring(isExitCode(1)),
  )
  if (!target) return { reason: 'Isolation needs a checked-out branch' }
  if (
    !(await git(source, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(ignoring(isExitCode(1))))
  )
    return { reason: noCommit }
  const previewLandingBranch = process.env.ULTIMATE_PREVIEW_BRANCH
  const project = process.env.ULTIMATE_PROJECT
  if (
    previewLandingBranch &&
    project &&
    source === (await realpath(await git(project, 'rev-parse', '--show-toplevel')))
  )
    return { source, target: previewLandingBranch }
  return { source, target }
}
