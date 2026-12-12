import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { defineExtension } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { meansNone } from '../../lib/errors.shared.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Branch } from '../lineage/api.ts'
import { MessagesApi } from '../messages/api.ts'
import { Profile, Standing, SubagentsApi } from '../subagents/api.ts'
import { UpdateApi } from '../update/api.ts'
import { WatchdogApi } from '../watchdog/api.ts'
import { StatusAction } from './refs.ts'
import type { Status } from './refs.ts'

const DAY = 24 * 60 * 60_000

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

export async function status(host: ExtensionHost, since: number, now: number): Promise<Status> {
  const conversations = host.conversations()
  const [clone, failures, open, counts] = await Promise.all([
    host.want(UpdateApi)?.state().catch(meansNone),
    host.want(WatchdogApi)?.failures(since),
    host.need(MessagesApi).openQuestions(context),
    host
      .need(ConversationsApi)
      .concluded(context)
      .then((concluded) => agentCounts(host, conversations, concluded)),
  ])
  return {
    at: now,
    ...(clone?.head ? { head: { behind: clone.behind } } : {}),
    ...(failures ? { failures } : {}),
    waiting: open.length,
    ...counts,
    extensions: host.extensions().map(({ name, enabled, server }) => ({
      name,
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
  return defineExtension({ name: 'status' })
}

export const pollActions = ['status']

export const actions = {
  status: implementAction(StatusAction, (args, { host }) => {
    const since = args && typeof args === 'object' && !Array.isArray(args) ? args.since : undefined
    if (since !== undefined && (typeof since !== 'number' || !Number.isFinite(since)))
      throw new Error('since must be epoch milliseconds')
    const now = Date.now()
    return status(host, since ?? now - DAY, now)
  }),
}
