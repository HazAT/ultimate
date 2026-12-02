import type { Context } from '@earendil-works/chord/context'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Messages } from '../messages/api.ts'
import type { Message, Question } from '../messages/api.ts'

export type IntentBrief = { brief: string; userInputs: string[] }
export type BlindInput = IntentBrief & {
  answeredQuestions: {
    questions: string[]
    answer: string
    selected: { label: string; detail?: string }[]
  }[]
  previewUrl: string
}

function commaSeparatedPicks(picks: string, labels: string[]) {
  const chunks = picks.split(', ')
  if (labels.every((label) => !label.includes(', '))) return chunks
  const matches = new Map<number, string[] | null>([[chunks.length, []]])
  const options = labels.map((label) => ({ label, length: label.split(', ').length }))
  for (let at = chunks.length - 1; at >= 0; at--) {
    for (const { label, length } of options) {
      const rest = matches.get(at + length)
      if (rest === undefined || chunks.slice(at, at + length).join(', ') !== label) continue
      if (!rest || matches.has(at)) {
        matches.set(at, null)
        break
      }
      matches.set(at, [label, ...rest])
    }
  }
  return matches.get(0) ?? []
}

function selectedOptions(question: Question, blocks: string[]) {
  const { text, ref, options = [] } = question
  if (!options.length) return []
  const heading = ref
    ? `(?:${RegExp.escape(ref)}: |${RegExp.escape(ref)}(?<keys>[a-z,]+)\\. ${RegExp.escape(text)}: )`
    : `${RegExp.escape(text)}: `
  const headingPattern = new RegExp(`^${heading}(?<picks>[\\s\\S]+)$`)
  const recorded = blocks.map((block) => block.match(headingPattern)?.groups).find(Boolean)
  if (!recorded) return []
  const { picks, keys } = recorded
  const labels = keys
    ? options.flatMap(({ key, label }) =>
        key && keys.split(',').includes(key) && `, ${picks}, `.includes(`, ${label}, `)
          ? [label]
          : [],
      )
    : question.kind === 'multi'
      ? commaSeparatedPicks(
          picks,
          options.map(({ label }) => label),
        )
      : [picks]
  return options.flatMap(({ label, detail }) =>
    labels.includes(label) ? [{ label, ...(detail !== undefined ? { detail } : {}) }] : [],
  )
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
    const blocks = answer.split('\n\n')
    const note = blocks.findIndex((block) => block.startsWith('Note: '))
    const selected = (message.questions ?? []).flatMap((question) =>
      selectedOptions(question, note === -1 ? blocks : blocks.slice(0, note)),
    )
    return [
      { questions: message.questions?.map(({ text }) => text) ?? [message.text], answer, selected },
    ]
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
  const quotes = quotedWords(intent)
  return {
    brief,
    userInputs: userInputs.filter(
      (words) => words.trim() && quotes.some((quote) => quote.includes(words)),
    ),
    answeredQuestions: answeredQuestions(log?.messages ?? [], conversation, message),
    previewUrl,
  }
}
