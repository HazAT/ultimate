import type { Context } from '@earendil-works/chord/context'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, Cursor, EntryId } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Messages } from '../messages/api.ts'
import type { Message } from '../messages/api.ts'
import { replacedBy } from '../../lib/message-state.shared.ts'

export type IntentBrief = { brief: string; quotedInBrief: string[]; question: string }
export type BlindInput = IntentBrief & {
  userInputs: string[]
  answeredQuestions: { questions: string[]; answer: string }[]
  previewUrl: string
}

function answeredQuestions(
  messages: readonly Message[],
  conversation: ConversationId,
  before: number,
) {
  const replies = new Map<number, string[]>()
  for (const { id, from, to, re, text } of messages.toSorted((a, b) => a.id - b.id))
    if (from === 'user' && to === conversation && re !== undefined && id < before)
      replies.set(re, [...(replies.get(re) ?? []), text])
  return messages.flatMap((message) => {
    if (
      message.from !== conversation ||
      message.to !== 'user' ||
      !message.reply ||
      (message.state !== 'answered' && replacedBy(message) === undefined)
    )
      return []
    const answer = replies.get(message.id)?.join('\n\n')
    if (answer === undefined) return []
    return [{ questions: message.questions?.map(({ text }) => text) ?? [message.text], answer }]
  })
}

function quotedWords(intent: string) {
  const blocks = Array.from(intent.matchAll(/(?:^ {0,3}>[^\n]*(?:\n|$))+/gm), ([block]) =>
    block.replace(/^ {0,3}>[ \t]?/gm, ''),
  )
  const inline = Array.from(
    intent.matchAll(/“([^”\n]+)”|"([^"\n]+)"/g),
    (match) => match[1] ?? match[2],
  )
  return [...blocks, ...inline]
}

async function personInputs(
  host: Pick<ExtensionHost, 'harness'>,
  conversation: ConversationId,
  maxEntryId: EntryId,
  ctx: Context,
) {
  const branch = await host.harness().conversation(conversation, ctx)
  const inputs: string[] = []
  let cursor: Cursor | undefined
  do {
    const page = await branch!.entries({ maxEntryId, order: 'ascending' }, 100, cursor, ctx)
    for (const { conversationId, kind, data, model } of page.items) {
      if (
        conversationId !== conversation ||
        kind !== 'pi.user' ||
        !data ||
        typeof data !== 'object' ||
        !('device' in data)
      )
        continue
      const input = model?.[0]
      if (input?.role !== 'user') continue
      const text =
        typeof input.content === 'string'
          ? input.content
          : input.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
      const typed = 'typed' in data && typeof data.typed === 'string' ? data.typed : text
      if (typed && !/<skill name="[^"\n]*" location="/.test(typed)) inputs.push(typed)
    }
    cursor = page.next
  } while (cursor !== undefined)
  return inputs
}

export async function gather(
  host: Pick<ExtensionHost, 'harness'>,
  conversation: ConversationId,
  ask: { message: number; entry: EntryId },
  intent: string,
  previewUrl: string,
  rewrite: (source: string) => Promise<IntentBrief>,
  ctx: Context,
): Promise<BlindInput> {
  const log = await host.harness().snapshot(Messages, ROOT_CONVERSATION_ID, ctx)
  const asked = log?.messages.find(({ id }) => id === ask.message)
  if (!asked) throw new Error('The question ShowMe records for is gone; ask a new question.')
  const { brief, quotedInBrief, question } = await rewrite(
    JSON.stringify({
      intent,
      question: {
        text: asked.text,
        questions: (asked.questions ?? []).map(({ text, options }) => ({
          text,
          options: (options ?? []).map(({ label, detail }) => ({ label, detail })),
        })),
      },
    }),
  )
  const quotes = quotedWords(intent)
  return {
    brief,
    quotedInBrief: quotedInBrief.filter(
      (words) => words.trim() && quotes.some((quote) => quote.includes(words)),
    ),
    question,
    userInputs: await personInputs(host, conversation, ask.entry, ctx),
    answeredQuestions: answeredQuestions(log?.messages ?? [], conversation, ask.message),
    previewUrl,
  }
}
