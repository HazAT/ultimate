import type { Context } from '@earendil-works/chord/context'
import { copyJson } from '@earendil-works/chord/json'
import type { JsonRepresentation } from '@earendil-works/chord/json'
import type { AssistantMessage, Message, Usage } from '@earendil-works/pi-ai'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../server/extensions.ts'
import { conversationIdentity } from './ids.shared.ts'

export function withIdentity(
  messages: readonly Message[],
  id: ConversationId,
  threadRoot: ConversationId | undefined,
): Message[] {
  const carries = (content: string) =>
    messages.some((message) => message.role === 'user' && message.content === content)
  const own = conversationIdentity(id)
  const cacheStablePrefix =
    threadRoot !== undefined && carries(own) ? conversationIdentity(threadRoot) : own
  if (carries(cacheStablePrefix)) return [...messages]
  const at = messages[0]?.role === 'system' ? 1 : 0
  return [
    ...messages.slice(0, at),
    { role: 'user', content: cacheStablePrefix, timestamp: 0 },
    ...messages.slice(at),
  ]
}

export async function replayAfterAnswer(
  host: ExtensionHost,
  {
    conversation,
    answer,
    threadRoot,
  }: {
    conversation: ConversationId
    answer: EntryId
    threadRoot?: ConversationId
  },
  ctx: Context,
) {
  const handle = (await host.harness().conversation(conversation, ctx))!
  const { model: ref, thinkingLevel } = await handle.agent(ctx)
  const model = ref && host.modelRuntime.getModel(ref.provider, ref.modelId)
  const { entries, messages } = await handle.context(ctx)
  const last = entries.findLast((entry) => entry.model?.[0]?.role === 'assistant')
  const message = last?.model?.[0]
  if (!model || last?.id !== answer || message?.role !== 'assistant') return undefined
  return {
    model,
    entries,
    answer: message,
    ask: (question: string, signal: AbortSignal) =>
      host.modelRuntime
        .streamSimple(
          model,
          {
            messages: [
              ...withIdentity(messages, conversation, threadRoot),
              { role: 'user', content: question, timestamp: Date.now() },
            ],
          },
          {
            ...(thinkingLevel && thinkingLevel !== 'off' ? { reasoning: thinkingLevel } : {}),
            signal,
          },
        )
        .result(),
  }
}

export const usageReceipt = (answer: AssistantMessage) => ({
  provider: answer.provider,
  model: answer.model,
  usage: copyJson(answer.usage, { omitUndefinedProperties: true }) as JsonRepresentation<Usage>,
  text: '',
  stopReason: answer.stopReason,
})

export const failureOf = (answer: AssistantMessage) =>
  answer.stopReason === 'error' || answer.stopReason === 'aborted'
    ? (answer.errorMessage ?? answer.stopReason)
    : undefined
