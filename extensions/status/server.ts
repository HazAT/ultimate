import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { DreamApi } from '../dream/api.ts'
import { HealthApi } from '../health/api.ts'
import { Branch } from '../lineage/api.ts'
import { MessagesApi } from '../messages/api.ts'
import { Profile, Standing, SubagentsApi } from '../subagents/api.ts'
import { UpdateApi } from '../update/api.ts'
import { WatchdogApi } from '../watchdog/api.ts'
import { StatusAction } from './refs.ts'
import type { Status } from './refs.ts'

const DAY = 24 * 60 * 60_000

async function projectProgress(host: ExtensionHost, signal: AbortSignal) {
  for (const extension of host.extensions()) {
    if (
      extension.name === 'status' ||
      !extension.enabled ||
      !extension.actions.includes('projectProgress')
    )
      continue
    const value = await host.invoke(extension.name, 'projectProgress', {}, signal).catch(meansNone)
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const { label, index, total } = value as Record<string, unknown>
    if (
      typeof label === 'string' &&
      label.trim() &&
      typeof index === 'number' &&
      Number.isSafeInteger(index) &&
      index >= 0 &&
      typeof total === 'number' &&
      Number.isSafeInteger(total) &&
      total > 0 &&
      index <= total
    )
      return { label, index, total }
  }
  return undefined
}

async function agentCounts(
  host: ExtensionHost,
  conversations: ReturnType<ExtensionHost['conversations']>,
  concluded: ReadonlySet<ConversationId>,
) {
  const standing = new Set(
    Object.values((await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, context)) ?? {}),
  )
  const open = conversations.filter(({ id }) => !concluded.has(id))
  const residents = new Set(
    (await host.need(SubagentsApi).residents(context)).map(({ name }) => name),
  )
  const branches = await Promise.all(
    open.map(async ({ id }) => !!(await host.harness().snapshot(Branch, id, context))?.branch),
  )
  const residentChats = await Promise.all(
    open.map(async ({ id, parentConversationId }) => {
      if (parentConversationId !== undefined) return false
      const definition = (await host.harness().snapshot(Profile, id, context))?.definition
      return definition !== undefined && residents.has(definition)
    }),
  )
  const agents = open.filter(
    ({ id }, index) => branches[index] || residentChats[index] || standing.has(id),
  )
  const owners = new Map(
    conversations.map(({ id, parentConversationId }) => [id, parentConversationId]),
  )
  const working = new Set<ConversationId>()
  for (const { id, busy } of conversations) {
    if (!busy) continue
    let at: ConversationId | undefined = id
    while (at !== undefined && !working.has(at)) {
      working.add(at)
      at = owners.get(at)
    }
  }
  return {
    busy: agents.filter(({ id }) => working.has(id)).length,
    idle: open.filter(({ id }, index) => branches[index] && !working.has(id)).length,
  }
}

export async function status(
  host: ExtensionHost,
  since: number,
  now: number,
  signal: AbortSignal,
): Promise<Status> {
  const update = host.want(UpdateApi)
  const watchdog = host.want(WatchdogApi)
  const health = host.want(HealthApi)
  const dream = host.want(DreamApi)
  const updateState = update?.state().catch(meansNone)
  const conversations = host.conversations()
  const [clone, failures, providers, open, dreamWaiting, progress, counts] = await Promise.all([
    updateState,
    watchdog?.failures(since),
    health?.providers(),
    host.need(MessagesApi).openQuestions(context),
    dream?.waiting(context) ?? 0,
    projectProgress(host, signal),
    host
      .need(ConversationsApi)
      .concluded(context)
      .then((concluded) => agentCounts(host, conversations, concluded)),
  ])
  const first = open[0]
  return {
    at: now,
    generation: host.system().process.generation,
    ...(progress ? { progress } : {}),
    ...(clone?.head
      ? {
          head: {
            sha: clone.head,
            ...(clone.branch ? { branch: clone.branch } : {}),
            behind: clone.behind,
            ahead: clone.ahead ?? 0,
            ...(clone.fetchedAt ? { fetchedAt: clone.fetchedAt } : {}),
            ...(clone.error ? { error: clone.error } : {}),
          },
        }
      : {}),
    ...(failures
      ? {
          failures: failures.map(({ conversation, title, at, error, retried, retries }) => ({
            conversation,
            title,
            at,
            error,
            retried,
            ...(retries ? { retries } : {}),
          })),
        }
      : {}),
    ...(providers
      ? {
          providers: providers.map(({ provider, state, error }) => ({
            provider,
            state,
            ...(state === 'failing' && error ? { error } : {}),
          })),
        }
      : {}),
    questions: {
      count: open.length,
      ...(first
        ? {
            first: { text: first.text, conversation: first.conversation, message: first.message },
          }
        : {}),
    },
    waiting: open.length + dreamWaiting,
    ...counts,
    extensions: host.extensions().map(({ name, source, enabled, server }) => ({
      name,
      source,
      enabled,
      ...(server?.error ? { error: server.error } : {}),
    })),
  }
}

export default function statusExtension(host: ExtensionHost) {
  host.need(MessagesApi)
  host.need(ConversationsApi)
  host.need(SubagentsApi)
  host.want(UpdateApi)
  host.want(WatchdogApi)
  host.want(HealthApi)
  host.want(DreamApi)
  return defineExtension({ name: 'status' })
}

export const pollActions = ['status']

export const actions = {
  status: implementAction(StatusAction, (args, { host, signal }) => {
    const since = args && typeof args === 'object' && !Array.isArray(args) ? args.since : undefined
    if (since !== undefined && (typeof since !== 'number' || !Number.isFinite(since)))
      throw new Error('since must be epoch milliseconds')
    const now = Date.now()
    return status(host, since ?? now - DAY, now, signal)
  }),
}
