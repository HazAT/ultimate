import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { configure, defineExtension } from '@earendil-works/pi-durable'
import { implementAction } from '../../lib/actions.ts'
import { agentDefinitions, definitionAgent, definitionFamily } from '../../lib/agents.ts'
import { parseConversationId } from '../../lib/ids.shared.ts'
import {
  answerIncludingClosingToolResults,
  lastSettledInputAnswer,
} from '../../lib/settled-answer.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ConversationsApi } from '../conversations/api.ts'
import { Family } from '../models/api.ts'
import { OpenAction } from './refs.ts'

export const actions = {
  open: implementAction(OpenAction, async (args, { host }) => {
    const { source } = (args ?? {}) as { source?: unknown }
    if (typeof source !== 'number') throw new Error('Expected { source: <conversation id> }')
    return { id: await open(host, parseConversationId(source)) }
  }),
}

async function open(host: ExtensionHost, source: ReturnType<typeof parseConversationId>) {
  const harness = host.harness()
  const conversation = await harness.conversation(source, context)
  if (!conversation) throw new Error(`No conversation #${source}`)
  const definition = (await agentDefinitions(host)).definitions.find(
    (candidate) => candidate.name === 'side-chat',
  )
  if (!definition) throw new Error('The side-chat agent definition is missing or fails to parse')
  const change = definitionAgent(definition, await conversation.agent(context), host.modelRuntime)
  const answer = await lastSettledInputAnswer(host, source, context)
  const id = await harness.commit(async (tx) => {
    const at = await answerIncludingClosingToolResults(tx, source, answer)
    const fork = await tx.forkConversation(source, at, { ownership: { kind: 'ownerless' } })
    await configure(tx, fork.id, change)
    ;(await tx.doc(Family, fork.id)).name = definitionFamily(definition, change)
    Object.assign(await tx.doc(host.metadata, fork.id), { title: 'Side chat', label: 'side-chat' })
    await host.need(ConversationsApi).setAutomaticSummaries(tx, fork.id, false)
    return fork.id
  }, context)
  harness.resume()
  return id
}

export default function sideChat(host: ExtensionHost) {
  host.need(ConversationsApi)
  return defineExtension({ name: 'side-chat' })
}
