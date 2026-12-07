import { parseConversationId } from '../../lib/ids.shared.ts'
import { copyJson } from '@earendil-works/chord/json'
import type { JsonValue } from '@earendil-works/chord/json'
import { onCommit } from '../../lib/commits.ts'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import {
  configure,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
  section,
  ToolTask,
} from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { hostDefault } from '../../lib/agents.ts'
import { empty, git, isolatable, noCommit, noRepository } from '../../lib/git.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi, Release } from '../conversations/api.ts'
import { Branches, WorkspacesApi } from './api.ts'
import { canWithdraw } from './entries.shared.ts'
import {
  DiskAction,
  GithubAction,
  InfoAction,
  IsolationAction,
  LanderReportEntry,
  PendingAction,
  ProgressAction,
  RepoAction,
  StatsAction,
  SubmissionWithdrawn,
  WithdrawAction,
} from './refs.ts'
import type { GithubRepo } from './refs.ts'
import { githubRepo, readGithubRepo } from '../../lib/project-identity.ts'
import { log, recordOutcome, sweepChecks } from './lander.ts'
import { landingPending, Workspaces, workspaces } from './workspaces.ts'
import { rebuiltOnOpen } from '../../lib/errors.shared.ts'
export const order = -200
export const docs = [Workspaces]
export const userActions = ['setupGit']
const githubReposOncePerProcess = new Map<string, Promise<GithubRepo>>()
function readRepo(key: string) {
  let repo = githubReposOncePerProcess.get(key)
  if (!repo) githubReposOncePerProcess.set(key, (repo = readGithubRepo(key)))
  return repo
}

const finish = (value: unknown) => ({
  output: [{ type: 'text' as const, text: JSON.stringify(value) }],
})
function workspaceId(args: unknown) {
  const id = args && typeof args === 'object' && 'id' in args ? args.id : undefined
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    throw new Error('Expected a workspace conversation id')
  return parseConversationId(id)
}
async function setupGit(host: ExtensionHost) {
  const checkout = await isolatable(host.projectRoot)
  if (!('reason' in checkout)) return
  if (!(await empty(host.projectRoot)))
    throw new Error('This folder has files; ask the agent to choose what the first commit holds')
  if (checkout.reason === noRepository) await git(host.projectRoot, 'init')
  else if (checkout.reason !== noCommit) throw new Error(checkout.reason)
  await git(host.projectRoot, 'commit', '--allow-empty', '--message', 'Initial commit')
  await workspaces(host).standLander(context)
}

export const actions = {
  github: implementAction(
    GithubAction,
    async (_args, { host }) => (await githubRepo(host.projectRoot)) ?? null,
  ),
  repo: implementAction(RepoAction, async (_args, { host }) => {
    const key = await githubRepo(host.projectRoot)
    return key ? readRepo(key) : null
  }),
  progress: implementAction(ProgressAction, (args, { host }) => {
    const ids = args && typeof args === 'object' && !Array.isArray(args) ? args.ids : undefined
    if (
      !Array.isArray(ids) ||
      ids.length > 100 ||
      ids.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    )
      throw new Error('Expected at most 100 conversation ids')
    return workspaces(host).progress((ids as number[]).map(parseConversationId), context)
  }),
  pending: implementAction(PendingAction, (args, { host }) => {
    const ids = args && typeof args === 'object' && !Array.isArray(args) ? args.ids : undefined
    if (
      !Array.isArray(ids) ||
      ids.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    )
      throw new Error('Expected workspace conversation ids')
    return workspaces(host).pending((ids as number[]).map(parseConversationId), context)
  }),
  async create(args: JsonValue, { host }: ActionContext) {
    const input = (args ?? {}) as { cwd?: string; title?: string }
    if (input.cwd !== undefined && typeof input.cwd !== 'string')
      throw new Error('cwd must be a string')
    if (input.title !== undefined && typeof input.title !== 'string')
      throw new Error('title must be a string')
    const agent = await hostDefault(host)
    const id = await host.harness().commit(async (tx) => {
      const conversation = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, conversation.id, agent)
      if (input.title) (await tx.doc(host.metadata, conversation.id)).title = input.title
      await workspaces(host).create(tx, conversation.id, input.cwd ?? host.projectRoot)
      return conversation.id
    }, context)
    host.harness().resume()
    return { id }
  },
  isolation: implementAction(IsolationAction, async (_args, { host }) => {
    const checkout = await isolatable(host.projectRoot)
    if ('reason' in checkout)
      return { reason: checkout.reason, empty: await empty(host.projectRoot) }
    const index = await host.harness().snapshot(Workspaces, ROOT_CONVERSATION_ID, context)
    if (index?.landerConversations[checkout.source] === undefined)
      await workspaces(host).standLander(context)
    return {}
  }),
  async setupGit(_args: JsonValue, { host }: ActionContext) {
    await setupGit(host)
    return {}
  },
  info: implementAction(InfoAction, (args, { host }) =>
    workspaces(host).info(workspaceId(args), context),
  ),
  discard(args: JsonValue, { host }: ActionContext) {
    return workspaces(host).discard(workspaceId(args), context)
  },
  withdraw: implementAction(WithdrawAction, async (args, ctx) => {
    const { host, by, device, writer, conversationId } = ctx
    const agent = by.source === 'agent' && !device ? conversationId : undefined
    const submission =
      args && typeof args === 'object' && 'submission' in args ? args.submission : undefined
    if (typeof submission !== 'string' || !submission.trim())
      throw new Error('Specify { submission } with the queued submission id')
    if (agent === undefined && !writer?.login)
      throw new Error(
        'Only the submitter, @ultimate, or a signed-in Tailscale viewer can withdraw a submission. Open Ultimate through its Tailscale URL to withdraw from the browser.',
      )

    return host.harness().commit(async (tx) => {
      const index = await tx.doc(Workspaces, ROOT_CONVERSATION_ID)
      const entry = index.queue.find((item) => item.id === submission)
      const previous = Object.hasOwn(index.results, submission)
        ? index.results[submission]
        : undefined

      if (agent !== undefined && agent !== (entry?.conversationId ?? previous?.conversationId)) {
        const standing = host.doc('ultimate.standing-agents')
        if (!standing || (await tx.doc(standing, ROOT_CONVERSATION_ID)).ultimate !== agent)
          throw new Error('Only the submitter or @ultimate can withdraw a submission as an agent')
      }
      const outcome = { outcome: 'withdrawn' } as const
      if (!entry) {
        if (previous?.outcome === 'withdrawn')
          return { ...(copyJson(previous) as typeof previous), id: submission, ...outcome }
        if (previous) throw new Error(`Submission ${submission} is already ${previous.outcome}`)
        throw new Error(`Unknown submission ${submission}`)
      }
      if (!canWithdraw(entry))
        throw new Error(
          entry.steps?.length || entry.state === 'landing' || entry.landed || entry.checked
            ? `Submission ${entry.id} has already started landing and can no longer be withdrawn`
            : `Submission ${entry.id} has no queue history. Let the lander handle it.`,
        )

      const lander = index.landerConversations[entry.source]
      const recorded = recordOutcome(index, entry, lander, outcome)
      const result = copyJson(recorded) as typeof recorded
      await log(tx, lander, entry, outcome)
      await host.emit(tx, SubmissionWithdrawn, {
        submission: entry.id,
        conversationId: entry.conversationId,
        target: entry.target,
        ...(agent === undefined ? {} : { by: agent }),
      })
      const content = `Your submission ${entry.id} (${result.tip.slice(0, 7)}) was withdrawn from the ${result.target} queue by ${agent === undefined ? 'the user' : `#${agent}`}. Submit again to requeue.`
      await host.need(ConversationsApi).submitAfter(tx, entry.conversationId, {
        type: 'write',
        requestId: `withdraw:${entry.id}`,
        entry: {
          kind: LanderReportEntry.kind,
          data: { id: entry.id, outcome: result },
          model: [{ role: 'user', content, timestamp: Date.now() }],
        },
      })
      return { ...result, id: entry.id }
    }, context)
  }),
  stats: implementAction(StatsAction, (_args, { host }) => workspaces(host).stats(context)),
  disk: implementAction(DiskAction, (_args, { host }) => workspaces(host).disk()),
}
export default function workspaceExtension(host: ExtensionHost) {
  host.want(Branches)
  const conversations = host.need(ConversationsApi)
  const service = workspaces(host)
  host.implement(WorkspacesApi, {
    ...service,
    git,
    doc: Workspaces,
    landingPending,
    setupGit: () => setupGit(host),
  })
  host.implement(Release, { release: (ids, caller) => service.release(ids, caller) })
  const resume = () =>
    service.resume(context).catch((error: unknown) => {
      host.notice(`Lander resume failed: ${String(error)}`)
    })
  const stand = () =>
    service.standLander(context).catch((error: unknown) => {
      host.notice(`Lander setup failed: ${String(error)}`)
    })
  host.onOpen(async (opened) => {
    const releaseController = new AbortController()
    const { signal } = releaseController
    const releasing = conversations
      .concluded(context)
      .then((ids) => service.release([...ids], context, signal))
      .then(() => service.sweep(context, signal))
      .catch((error: unknown) => {
        host.notice(`Workspace release failed: ${String(error)}`)
      })
    opened.defer(async () => {
      releaseController.abort()
      await releasing
    })
    const unsubscribe = onCommit(host.harness(), (publication) => {
      for (const change of publication.changes) {
        if (
          change.type !== 'task' ||
          change.value.kind !== service.Lander.definition.name ||
          change.value.state.status !== 'terminal' ||
          change.value.state.outcome.status !== 'faulted'
        )
          continue
        const faultedTaskFromCurrentCode = service.started.has(change.value.id)
        if (faultedTaskFromCurrentCode)
          host.notice(
            `Lander task ${change.value.id} faulted: ${change.value.state.outcome.error.message}; its queue resumes on the next submit or restart`,
          )
        else rebuiltOnOpen('open resumes every lander queue', resume())
      }
    })
    opened.defer(unsubscribe)
    await stand()
    await sweepChecks(host.home).catch((error: unknown) => {
      host.notice(`Lander check sweep failed: ${String(error)}`)
    })
    await resume()
  })
  return defineExtension({
    name: 'workspaces',
    tasks: [service.Preparation, service.Lander],
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, caller) => {
          const reportsWithoutTouchingCheckout = call.name === 'message' || call.name === 'ask'
          if (reportsWithoutTouchingCheckout) return undefined
          const reason = await service.unavailable(api.conversationId, caller)
          return reason
            ? {
                block: `${reason}. Report it in your final answer, or with \`message\` or \`ask\`.`,
              }
            : undefined
        },
      }),
      hook(GenerationTask, {
        refuseInput: async (_input, api) => {
          const index = await api.tx.doc(Workspaces, ROOT_CONVERSATION_ID)
          return Object.values(index.landerConversations).includes(api.conversationId)
            ? 'The lander runs no model; its conversation is the landing log'
            : undefined
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'workspace',
        executionMode: 'sequential',
        description:
          'Inspect your workspace and source tips, or submit your clean, verified tip to the lander (submit requires divergence from the original request).',
        parameters: obj({
          action: strEnum(['status', 'submit']),
          divergence: opt(
            str({
              description:
                "Required for submit. How the delivered result differs from what was originally asked: new agreements, a different approach or library, changed scope. Say 'None' when it matches.",
            }),
          ),
        }),
        async execute({ action, divergence }, api, caller) {
          if (action === 'status')
            return finish({
              conversationId: api.conversationId,
              workspace: await service.info(api.conversationId, caller),
            })
          await api.commit(async (tx) => {
            const row = await tx.conversation(api.conversationId)
            if (
              !row ||
              row.owner ||
              Object.values(
                (await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).landerConversations,
              ).includes(api.conversationId)
            )
              throw new Error(`Only a top-level main conversation can ${action} its own workspace`)
          }, caller)
          return finish(await service.submit(api.conversationId, divergence ?? '', caller))
        },
      }),
    ],
    sections: [
      section('workspace_workflow', async (input, caller) => {
        await service.ready(input.conversationId, caller)
        const own = await service.get(input.conversationId, caller)
        if (!own) return undefined
        const head = `Workspace: ${own.path} (branch ${own.branch}).\nSource: ${own.source}, target: ${own.target}.\n\`workspace status\` shows both tips.`
        const row = await host
          .harness()
          .commit((tx) => tx.conversation(input.conversationId), caller)
        if (row?.owner)
          return `${head} You are a subagent: commit your verified work in this worktree and report the commit to your owner, who lands it. Only a top-level conversation can \`workspace submit\`.`
        return `${head} Finish with \`workspace submit\` once your tip is committed and verified: the lander merges it into ${own.target} with whatever landed meanwhile, runs the project's checks, fast-forwards ${own.target} and pushes when configured; keep working meanwhile and do not merge ${own.target} yourself first. A failure comes back to you as a message: fix it and submit again. A landing reaches whoever started you as its card, and concludes you unless other work is still under way.`
      }),
    ],
  })
}
