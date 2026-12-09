import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { AgentDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { git, isolatable } from '../../lib/git.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { SubmissionLanded, WorkspacesApi } from '../workspaces/api.ts'
import { reviewDiff } from './diff.ts'
import { DiffAction } from './refs.ts'

const index = (host: ExtensionHost, ctx: Context) =>
  host.harness().snapshot(host.need(WorkspacesApi).doc, ROOT_CONVERSATION_ID, ctx)

function conversationOf(value: unknown): ConversationId | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new Error('conversation must be a conversation id')
  return parseConversationId(value)
}

async function sourceCheckout(host: ExtensionHost, conversation?: ConversationId) {
  if (conversation === undefined) return host.projectRoot
  const workspace = (await index(host, context))?.items[String(conversation)]
  if (workspace?.state === 'ready') return workspace.path
  if (workspace?.source) return workspace.source
  const agent = await host.harness().snapshot(AgentDoc, conversation, context)
  return agent?.cwd || host.projectRoot
}

async function target(host: ExtensionHost, branch: string, cwd: string) {
  const items = Object.values((await index(host, context))?.items ?? {})
  const owned = items.find((item) => item.branch === branch)
  if (owned) return owned.target
  const project = await isolatable(host.projectRoot)
  if (!('reason' in project)) return project.target

  const on = await git(cwd, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch(() => '')
  if (on) return on
  throw new Error(project.reason)
}

async function resolveLandedBranch(host: ExtensionHost, cwd: string, spec: string) {
  if (!spec.startsWith('branch:')) return spec
  const branch = spec.slice('branch:'.length)
  const existingBranchRef = await git(
    cwd,
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `refs/heads/${branch}`,
  ).catch(() => '')
  if (existingBranchRef) return spec
  const doc = await index(host, context)
  const owner = Object.entries(doc?.items ?? {}).find(([, item]) => item.branch === branch)?.[0]
  const landed = Object.values(doc?.results ?? {}).findLast(
    (result) => result.outcome === 'landed' && String(result.conversationId) === owner,
  )
  if (landed?.base) return `${landed.base}...${landed.tip}`

  const [event] = await host.eventLog
    .recent({ events: [SubmissionLanded], limit: 200 })
    .then((landings) => landings.filter(({ data }) => String(data.conversationId) === owner))
  return event ? `${event.data.base}...${event.data.sha}` : 'uncommitted'
}

const worktreeOf = (spec: string) => {
  const id = /^uncommitted:([1-9]\d*)$/.exec(spec.trim())?.[1]
  return id === undefined ? undefined : parseConversationId(Number(id))
}

export const actions = {
  diff: implementAction(DiffAction, async (args, { host, signal }) => {
    const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
    if (typeof input.spec !== 'string') throw new Error('Expected { spec }')

    const worktree = worktreeOf(input.spec)
    const cwd = await sourceCheckout(host, worktree ?? conversationOf(input.conversation))
    const shown =
      worktree === undefined
        ? await resolveLandedBranch(host, cwd, input.spec.trim())
        : 'uncommitted'
    const diff = await reviewDiff(cwd, shown, {
      target: (branch) => target(host, branch, cwd),
      signal,
    })
    if (worktree !== undefined)
      return { ...diff, spec: input.spec, title: `Uncommitted changes in #${worktree}` }

    const branchGoneWithoutLanding = shown === 'uncommitted'
    return branchGoneWithoutLanding ? diff : { ...diff, spec: input.spec }
  }),
}

export default { name: 'review' }
