import type { Context } from '@earendil-works/chord/context'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Messages } from '../messages/api.ts'
import type { Message } from '../messages/api.ts'

export type IntentBrief = { brief: string; userInputs: string[] }
export type BlindInput = IntentBrief & {
  answeredQuestions: { questions: string[]; answer: string }[]
  previewUrl: string
}

function answeredQuestions(
  messages: readonly Message[],
  conversation: ConversationId,
  before: number,
) {
  const replies = new Map(
    messages.flatMap(({ id, from, to, re, text }) =>
      from === 'user' && to === conversation && re !== undefined && id < before
        ? [[re, text] as const]
        : [],
    ),
  )
  return messages.flatMap((message) => {
    if (
      message.from !== conversation ||
      message.to !== 'user' ||
      !message.reply ||
      message.state !== 'answered'
    )
      return []
    const answer = replies.get(message.id)
    if (answer === undefined) return []
    return [{ questions: message.questions?.map(({ text }) => text) ?? [message.text], answer }]
  })
}

export async function gather(
  host: Pick<ExtensionHost, 'harness'>,
  conversation: ConversationId,
  message: number,
  intent: string,
  previewUrl: string,
  rewrite: (intent: string) => Promise<IntentBrief>,
  ctx: Context,
): Promise<BlindInput> {
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx)
  const { brief, userInputs } = await rewrite(intent)
  return {
    brief,
    userInputs: userInputs.filter((words) => words.trim() && intent.includes(words)),
    answeredQuestions: answeredQuestions(log?.messages ?? [], conversation, message),
    previewUrl,
  }
}
