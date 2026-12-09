import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing, Subagents, SubagentsApi } from '../subagents/api.ts'
import { ConversationsApi, Thread } from '../conversations/api.ts'
import type { Remote } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const Started = defineDoc<{
  by?: ConversationId
  yielded?: TaskId
  lastRoute?: TaskId<null>
}>({
  kind: 'board.started',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

export async function starterOf(host: ExtensionHost, id: ConversationId | 'user', ctx: Context) {
  if (typeof id !== 'number') return undefined
  const by = (await host.harness().snapshot(Started, id, ctx))?.by
  return by === undefined ? undefined : openThreadOrSource(host, by, ctx)
}

/** `id`, or when it is a concluded thread, the first open conversation up its chain of sources. */
export async function openThreadOrSource(host: ExtensionHost, id: ConversationId, ctx: Context) {
  return host.harness().commit((tx) => openThreadOrSourceIn(host, tx, id), ctx)
}

/** `openThreadOrSource` inside `tx`. */
export async function openThreadOrSourceIn(host: ExtensionHost, tx: Tx, id: ConversationId) {
  const concluded = await host.need(ConversationsApi).concludedIn(tx)
  let at = id
  while (concluded.has(at)) {
    const source = (await tx.doc(Thread, at)).source
    if (source === undefined) break
    at = source
  }
  return at
}

/** The conversation `id` acts for: the root of its chain of threads, or itself. */
export async function actsFor(host: Pick<ExtensionHost, 'harness'>, id: ConversationId, ctx: Context) {
  return (await host.harness().snapshot(Thread, id, ctx))?.root ?? id
}

export async function parentOf(host: ExtensionHost, id: ConversationId, ctx: Context) {
  const owner = (await host.harness().commit((tx) => tx.conversation(id), ctx))?.owner
    ?.conversationId
  if (owner === undefined) return undefined
  return (await host.harness().snapshot(Subagents, owner, ctx))?.agents[String(id)]
    ? owner
    : undefined
}
export async function senderName(
  host: ExtensionHost,
  id: ConversationId | 'user' | 'remote',
  ctx: Context,
) {
  if (id === 'user') return 'user'
  if (typeof id !== 'number') return 'another Ultimate'
  const index = await host.harness().snapshot(Standing, ROOT_CONVERSATION_ID, ctx)
  const name = Object.keys(index ?? {}).find((candidate) => index?.[candidate] === id)
  return `#${id}${name ? ` (@${name})` : ''}`
}
export async function resolveRecipient(
  host: ExtensionHost,
  to: string,
  from: ConversationId | 'user',
  ctx: Context,
) {
  if (to === 'user') return to
  let id: ConversationId | undefined
  if (to.startsWith('@')) {
    const service = host.need(SubagentsApi)
    const valid = await service.residents(ctx)
    if (!valid.some((item) => `@${item.name}` === to))
      throw new Error(
        `Unknown address ${to}. Valid standing agents: ${valid.map((item) => `@${item.name}`).join(', ') || '(none)'}`,
      )
    id = await service.standing(to.slice(1), ctx)
  } else if (/^#?\d+$/.test(to)) id = parseConversationId(Number(to.replace('#', '')))
  if (id === undefined) throw new Error(`No recipient for ${to}`)
  if (id === from) throw new Error('You cannot message yourself')
  if (!(await host.harness().commit((tx) => tx.conversation(id), ctx)))
    throw new Error(`Unknown conversation #${id}`)
  return id
}

export const remoteLabel = (remote: Pick<Remote, 'project' | 'machine'>) =>
  `@ultimate@${remote.project} on ${remote.machine}`
