import { ignoring, isExitCode } from '../../lib/errors.shared.ts'
import { defaultRemote } from '../../lib/fast-forward.ts'
import type { Git } from '../../lib/fast-forward.ts'

const FORMER = 'main'
const APP = 'durable'
const MAIN = `refs/remotes/origin/${FORMER}`
const DURABLE = `refs/remotes/origin/${APP}`

async function sharesHistory(git: Git, ref: string) {
  if (await git('merge-base', 'HEAD', ref).catch(ignoring(isExitCode(1)))) return true
  if ((await git('rev-parse', '--is-shallow-repository')) === 'true')
    throw new Error(
      `This shallow clone lacks the history to compare it with ${ref}; run git fetch --unshallow`,
    )
  return false
}

async function trackedBranch(git: Git) {
  const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD').catch(
    ignoring(isExitCode(1)),
  )
  const upstream = branch
    ? await git('for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`)
    : ''
  return { branch, upstream }
}

type Tracked = Awaited<ReturnType<typeof trackedBranch>>

async function whyNotDurable(git: Git, { branch, upstream }: Tracked) {
  if (!(await git('for-each-ref', DURABLE)))
    return `origin has no ${APP} branch either; see which repository origin is with git remote -v`
  if (!(await sharesHistory(git, DURABLE)))
    return `origin/${APP} shares none either; see which repository origin is with git remote -v`
  if (branch !== FORMER && branch !== APP)
    return `The app continues on origin/${APP}, but the checkout is on ${branch || 'a detached HEAD'}; switch to the branch the app was installed on, then check again`
  if (upstream !== MAIN && upstream !== DURABLE)
    return `The app continues on origin/${APP}, but ${branch} tracks ${upstream.replace('refs/remotes/', '') || 'no remote branch'}; update it from there yourself`
  if (branch === FORMER && (await git('for-each-ref', `refs/heads/${APP}`)))
    return `The app continues on origin/${APP}, but the checkout has a ${APP} branch already; rename that one, then check again`
  return undefined
}

const moves = (branch: string | undefined) => [
  ...(branch === FORMER ? [['branch', '-m', FORMER, APP]] : []),
  ['branch', '-u', `origin/${APP}`, APP],
  ['remote', 'set-head', 'origin', APP],
]

export async function unrelatedRefusal(git: Git) {
  const { remote } = await defaultRemote(git)
  if (await sharesHistory(git, remote)) return undefined
  const tracked = await trackedBranch(git)
  const commands = moves(tracked.branch).map((args) => ['git', ...args].join(' '))
  const next =
    (await whyNotDurable(git, tracked)) ??
    `The app continues on origin/${APP}. To follow it, run: ${commands.join(' && ')}`
  return `${remote} shares no commit with this checkout, so it isn't an update for it. ${next}`
}

export async function followDurable(git: Git) {
  const { branch: originDefault } = await defaultRemote(git)
  if (originDefault !== FORMER && originDefault !== APP) return
  const tracked = await trackedBranch(git)
  if (originDefault === APP && tracked.branch === APP && tracked.upstream === DURABLE) return
  const mainIsStillTheApp = (await git('for-each-ref', MAIN)) && (await sharesHistory(git, MAIN))
  if (mainIsStillTheApp || (await whyNotDurable(git, tracked))) return
  for (const args of moves(tracked.branch)) await git(...args)
}
