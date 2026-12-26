import { realpath } from 'node:fs/promises'
import { parseConversationId } from '../../lib/ids.shared.ts'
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
import type { ConversationId } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { hostDefault } from '../../lib/agents.ts'
import type { ActionInput } from '../../lib/actions.ts'
import { git, isolatable } from '../../lib/git.ts'
import { installedSince, installOwed } from '../../lib/packages.ts'
import type { ActionContext } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { DEFAULT_DRAIN_TIMEOUT_MS } from '../../shared/protocol.ts'
import { ConversationsApi, Release } from '../conversations/api.ts'
import { Branches, CheckCache, WorkspacesApi } from './api.ts'
import {
  GithubAction,
  InfoAction,
  IsolationAction,
  LandingsAction,
  PendingAction,
  ProgressAction,
  RepoAction,
  SubmissionLanded,
} from './refs.ts'
import type { GithubRepo } from './refs.ts'
import { githubRepo, readGithubRepo } from '../../lib/project-identity.ts'
import { sweepChecks } from './lander.ts'
import { landingPending, Workspaces, workspaces } from './workspaces.ts'
import { rebuiltOnOpen } from '../../lib/errors.shared.ts'
export const order = -200
export const docs = [Workspaces]
const githubReposOncePerProcess = new Map<string, Promise<GithubRepo>>()
function readRepo(key: string) {
  let repo = githubReposOncePerProcess.get(key)
  if (!repo) githubReposOncePerProcess.set(key, (repo = readGithubRepo(key)))
  return repo
}

const services = new WeakMap<ExtensionHost, ReturnType<typeof workspaces>>()
function serviceFor(host: ExtensionHost) {
  let service = services.get(host)
  if (!service) services.set(host, (service = workspaces(host)))
  return service
}

const finish = (value: unknown) => ({
  output: [{ type: 'text' as const, text: JSON.stringify(value) }],
})
function workspaceId(args: ActionInput<{ id: number }>) {
  const id = args && typeof args === 'object' && !Array.isArray(args) ? args.id : undefined
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    throw new Error('Expected a workspace conversation id')
  return parseConversationId(id)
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
  landings: implementAction(LandingsAction, (args, { host }) => {
    const limit = (args as { limit?: unknown } | null)?.limit ?? 20
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error('limit must be an integer from 1 to 100')
    return host.eventLog.recent({ events: [SubmissionLanded], limit })
  }),
  progress: implementAction(ProgressAction, (args, { host }) => {
    const ids = args && typeof args === 'object' && !Array.isArray(args) ? args.ids : undefined
    if (
      !Array.isArray(ids) ||
      ids.length > 100 ||
      ids.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    )
      throw new Error('Expected at most 100 conversation ids')
    return serviceFor(host).progress((ids as number[]).map(parseConversationId), context)
  }),
  pending: implementAction(PendingAction, (args, { host }) => {
    const ids = args && typeof args === 'object' && !Array.isArray(args) ? args.ids : undefined
    if (
      !Array.isArray(ids) ||
      ids.some((id) => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
    )
      throw new Error('Expected workspace conversation ids')
    return serviceFor(host).pending((ids as number[]).map(parseConversationId), context)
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
      await serviceFor(host).create(tx, conversation.id, input.cwd ?? host.projectRoot)
      return conversation.id
    }, context)
    host.harness().resume()
    return { id }
  },
  isolation: implementAction(IsolationAction, async (_args, { host }) => {
    const checkout = await isolatable(host.projectRoot)
    if ('reason' in checkout) return { reason: checkout.reason }
    const index = await host.harness().snapshot(Workspaces, ROOT_CONVERSATION_ID, context)
    if (index?.landerConversations[checkout.source] === undefined)
      await serviceFor(host).standLander(context)
    return {}
  }),
  info: implementAction(InfoAction, (args, { host }) =>
    serviceFor(host).info(workspaceId(args), context),
  ),
  discard(args: JsonValue, { host }: ActionContext) {
    return serviceFor(host).discard(workspaceId(args), context)
  },
}
export async function restartAfterLanding(
  host: Pick<
    ExtensionHost,
    'projectRoot' | 'ultimateRoot' | 'coreChanged' | 'system' | 'restart' | 'notice'
  >,
) {
  if (process.env.ULTIMATE_INSTANCE_OWNER) return
  if ((await realpath(host.projectRoot)) !== (await realpath(host.ultimateRoot))) return
  if (await installOwed(host.ultimateRoot)) return
  const stale =
    host.coreChanged() ||
    (await installedSince(host.ultimateRoot, Date.parse(host.system().process.startedAt)))
  if (!stale) return
  const error = await host.restart(async () => {}, {
    drain: { timeoutMs: DEFAULT_DRAIN_TIMEOUT_MS, reason: 'Restarting for landed core changes' },
  })
  if (!error.startsWith('A core swap is already in progress'))
    host.notice(`Restart after landing failed: ${error}`)
}

export default function workspaceExtension(host: ExtensionHost) {
  host.want(Branches)
  host.want(CheckCache)
  const conversations = host.need(ConversationsApi)
  const service = serviceFor(host)
  host.implement(WorkspacesApi, {
    ...service,
    git,
    doc: Workspaces,
    landingPending,
  })
  let scheduleRelease: ((ids: ConversationId[]) => void) | undefined
  host.implement(Release, {
    release: (ids) => {
      if (ids.length) scheduleRelease?.(ids)
    },
  })
  if (!process.env.ULTIMATE_INSTANCE_OWNER)
    host.react(
      'restart-landed',
      [SubmissionLanded],
      async () => {
        rebuiltOnOpen(
          'a new core boots on the landed code, and restarts are idempotent',
          restartAfterLanding(host).catch((error: unknown) =>
            host.notice(`Restart after landing: ${String(error)}`),
          ),
        )
      },
      { from: 'now' },
    )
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
    let releasing = conversations
      .concluded(context)
      .then((ids) => service.releaseOwnHome([...ids], context, signal))
      .then(() => service.sweep(context, signal))
      .catch((error: unknown) => {
        host.notice(`Workspace release failed: ${String(error)}`)
      })
    const schedule = (ids: ConversationId[]) => {
      releasing = releasing
        .then(async () => {
          if (signal.aborted) return
          const concluded = await conversations.concluded(context)
          const pending = ids.filter((id) => concluded.has(id))
          if (!pending.length) return
          for (const { id, reason } of await service.release(pending, context, signal))
            if (reason)
              host.notice(
                `Cleaning up the checkout of #${id} failed, retried on the next start: ${reason}`,
              )
        })
        .catch((error: unknown) => {
          host.notice(`Workspace release failed: ${String(error)}`)
        })
    }
    scheduleRelease = schedule
    opened.defer(async () => {
      if (scheduleRelease === schedule) scheduleRelease = undefined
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
