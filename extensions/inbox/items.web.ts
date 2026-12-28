import type { ConversationId } from '@earendil-works/pi-durable'
import type { Nodes } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { closedWord, openQuestion } from '../../lib/message-state.shared.ts'
import type { Message } from '../messages/refs.ts'
import type { InboxItem } from './points.web.ts'
import type { Item } from './refs.ts'

export const SURFACE = 'board'
export const SELECTED = 'ext.board.selected'
export const FILTER = 'ext.board.filter'
export const OWNER = 'ext.board.owner'
export const WAIT_WARNING_AFTER_MS = 60 * 60_000
export const amber = 'text-amber-700 dark:text-amber-300'

export type Anchor = { key: string; at: number }
export type Selection = (Anchor & { open: boolean }) | null
export type Entry = Anchor & { closed?: { at: number; reply?: Message } } & (
    | { message: Message; item?: undefined; own?: undefined }
    | { item: InboxItem; message?: undefined; own?: undefined }
    | { own: Item; message?: undefined; item?: undefined }
  )
export const filters = ['all', 'question', 'todo'] as const
export type Filter = (typeof filters)[number]
export const asFilter = (stored: string): Filter =>
  filters.find((filter) => filter === stored) ?? 'all'
type Sender = { conversation?: ConversationId; from?: string }
export type Row = Anchor &
  Sender & {
    tag: string
    title: string
    gist?: string
    more?: number
    message?: number
    look?: Look
    closed?: string
    answer?: string
    call?: string
  }

const messageKey = (id: number) => `message:${id}`

export function keyOf(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? messageKey(value) : undefined
  if (typeof value !== 'string' || !value) return undefined
  return /^\d+$/.test(value) ? messageKey(Number(value)) : value
}

export const inboxItems = (
  messages: readonly Message[],
  provided: readonly (readonly InboxItem[])[] = [],
  own: readonly Item[] = [],
): Entry[] =>
  [
    ...messages
      .filter(openQuestion)
      .toReversed()
      .map((message) => ({
        key: messageKey(message.id),
        at: message.at,
        message,
      })),
    ...provided.flat().map((item) => ({ key: item.key, at: item.at, item })),
    ...own
      .filter((item) => item.done === undefined)
      .map((item) => ({
        key: `${item.kind}:${item.id}`,
        at: item.at,
        own: item,
      })),
  ].toSorted(byAge)

export function closedItems(messages: readonly Message[], own: readonly Item[] = []): Entry[] {
  const latestReply = new Map(
    messages.flatMap((m) => (m.from === 'user' && m.re !== undefined ? [[m.re, m]] : [])),
  )
  return [
    ...messages.flatMap((message) => {
      const reply = latestReply.get(message.id)
      const settled = message.state === 'answered' || message.state === 'dismissed'
      return message.to === 'user' && settled && reply
        ? [
            {
              key: messageKey(message.id),
              at: message.at,
              message,
              closed: { at: reply.at, reply },
            },
          ]
        : []
    }),
    ...own.flatMap((item) =>
      item.done === undefined
        ? []
        : [{ key: `${item.kind}:${item.id}`, at: item.at, own: item, closed: { at: item.done } }],
    ),
  ].toSorted((a, b) => b.closed.at - a.closed.at || byAge(b, a))
}

export const sections = ['answered', 'completed', 'dismissed'] as const
export type Section = (typeof sections)[number]
export const sectionOf = (entry: Entry): Section =>
  entry.message?.state === 'answered'
    ? 'answered'
    : entry.own?.kind === 'todo'
      ? 'completed'
      : 'dismissed'
export const closedWords: Record<Section, string> = {
  answered: 'Answered',
  completed: 'Completed',
  dismissed: 'Dismissed',
}

export function answerLine({ response, text }: Pick<Message, 'response' | 'text'>) {
  if (!response) return text
  const answers = response.answers.map(({ answer }) => [answer].flat().join(', '))
  return [...answers, response.note].filter(Boolean).join(' · ')
}

export const waitsOnUser = (entry: Entry) => entry.own?.owner !== 'ultimate'

export const kindOf = (entry: Entry) => (entry.message ? 'question' : entry.own?.kind)

export type Look = 'question' | 'preview' | 'notice' | 'failure' | 'todo' | 'delegated'

export const lookOf = (entry: Entry): Look | undefined =>
  entry.message
    ? previewUrl(entry.message.text) && !entry.closed
      ? 'preview'
      : 'question'
    : entry.own?.kind === 'todo' && entry.own.owner === 'ultimate'
      ? 'delegated'
      : entry.own?.kind

const sinceWords: Record<Look, string> = {
  question: 'Asked',
  preview: 'Asked',
  notice: 'Received',
  failure: 'Failed',
  todo: 'Added',
  delegated: 'Added',
}

export const since = (look: Look | undefined, at: number) =>
  `${look ? sinceWords[look] : 'Waiting since'} ${new Date(at).toLocaleString()}`

export const late = (look: Look | undefined, at: number, now: number) =>
  (look === undefined || look === 'question' || look === 'preview') &&
  now - at > WAIT_WARNING_AFTER_MS

export const filterFor = (key: string): Filter => (key.startsWith('message:') ? 'question' : 'all')

export const filtered = (entries: readonly Entry[], filter: Filter) =>
  filter === 'all'
    ? entries.filter(waitsOnUser)
    : entries.filter((entry) => kindOf(entry) === filter)

const byAge = (a: Anchor, b: Anchor) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

export function shown<T extends Anchor>(entries: readonly T[], selected: Selection): T | undefined {
  if (!selected) return entries[0]
  return (
    entries.find((entry) => entry.key === selected.key) ??
    entries.find((entry) => byAge(entry, selected) > 0) ??
    entries.at(-1)
  )
}

export const UNLOADED = 0

export function selectionAfterChange(
  entries: readonly Anchor[],
  selected: Selection,
): Selection | undefined {
  if (!selected) return undefined
  const entry = entries.find((candidate) => candidate.key === selected.key)
  if (entry) return entry.at === selected.at ? undefined : { ...selected, at: entry.at }
  const linkStillLoading = selected.at === UNLOADED
  if (linkStillLoading) return undefined
  const successor = shown(entries, selected)
  return successor && { key: successor.key, at: successor.at, open: selected.open }
}

export type CardMention = {
  message: Message
  from: ConversationId
  state: 'waiting' | 'answered' | 'dismissed' | 'replaced' | 'closed' | undefined
}

export function cardMention(messages: readonly Message[], id: number): CardMention | undefined {
  const message = messages.find((candidate) => candidate.id === id)
  if (message?.to !== 'user' || typeof message.from !== 'number') return undefined
  const state = openQuestion(message)
    ? 'waiting'
    : message.state === 'answered' || message.state === 'dismissed'
      ? (closedWord(message) ?? message.state)
      : undefined
  return { message, from: message.from, state }
}

export const previewUrl = (text: string) =>
  /https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/[^\s)<>\]`*]*)?/.exec(text)?.[0]

export function lead(text: string) {
  const trimmed = text.trimStart()
  const bold = /^\*\*(.+?)\*\*[:.]?\s*/.exec(trimmed)
  if (bold) return { title: bold[1].trim(), body: trimmed.slice(bold[0].length) }
  const [first = '', ...rest] = trimmed.split('\n')
  return {
    title: first.replace(/^(?:\s*(?:#{1,6}(?=\s)|>|[-*+](?=\s)))+\s*/, '').trim(),
    body: rest.join('\n').trim(),
  }
}

export const asOneParagraph = (title: string) =>
  title
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
    .replace(
      /^(?:#{1,6}(?=\s|$)|[-+*](?=\s|$)|[-*_](?=[-*_\s]*$)|>|[`~](?=[`~]{2})|\[(?=[^\]]*\]:))/,
      '\\$&',
    )

const inline = unified().use(remarkParse).use(remarkGfm)
const textOf = (node: Nodes): string =>
  node.type === 'html'
    ? ''
    : node.type === 'break'
      ? ' '
      : 'value' in node
        ? node.value
        : 'children' in node
          ? node.children.map(textOf).join('')
          : ''

export const readerText = (title: string) => textOf(inline.parse(asOneParagraph(title))).trim()

export const tagOf = (entry: Entry) =>
  entry.message
    ? lookOf(entry)!
    : entry.own
      ? entry.own.kind === 'todo'
        ? entry.own.owner === 'ultimate'
          ? 'to-do · @ultimate'
          : 'to-do'
        : entry.own.kind
      : entry.item.tag

const sender = (from: Message['from'] | undefined): Sender =>
  typeof from === 'number' ? { conversation: from } : { from }

export const senderOf = (entry: Entry): Sender =>
  entry.own
    ? entry.own.conversation === undefined
      ? {}
      : { conversation: entry.own.conversation }
    : sender(entry.message ? entry.message.from : entry.item.conversation)

export const titleOf = (entry: Entry) =>
  entry.message ? lead(entry.message.text).title : (entry.own?.text ?? entry.item!.title)

const itemPrompts: Record<Item['kind'], (item: Item) => string> = {
  todo: (item) =>
    `${item.owner === 'user' ? 'Help me with' : 'Work on'} to-do #${item.id}: ${item.text}`,
  notice: (item) => `Regarding notice #${item.id}: ${item.text}`,
  failure: (item) =>
    `Regarding failed run #${item.id}${item.conversation === undefined ? '' : ` (in #${item.conversation})`}: ${item.text}`,
}

export const itemPrompt = (item: Item): string => itemPrompts[item.kind](item)

export function entryPrompt(entry: Entry): string {
  if (entry.own) return itemPrompt(entry.own)
  if (entry.message) {
    const title = readerText(lead(entry.message.text).title)
    const from = typeof entry.message.from === 'number' ? ` from #${entry.message.from}` : ''
    return `Regarding message #${entry.message.id}${from}${title ? `: ${title}` : ''}`
  }
  const title = readerText(entry.item.title)
  const from = entry.item.conversation === undefined ? '' : ` (in #${entry.item.conversation})`
  return `Regarding ${entry.item.tag}${from}${title ? `: ${title}` : ''}`
}

export function toRow(entry: Entry): Row {
  const { key, message, item, closed } = entry
  const at = closed?.at ?? entry.at
  const gist = message ? message.questions?.[0]?.text : item?.gist
  return {
    key,
    at,
    ...senderOf(entry),
    tag: tagOf(entry),
    title: readerText(titleOf(entry)),
    gist: gist && readerText(gist),
    more: Math.max(0, (message?.questions?.length ?? 0) - 1),
    message: message?.id,
    look: lookOf(entry),
    ...(closed && {
      closed: closedWords[sectionOf(entry)],
      call: message?.call,
      answer: closed.reply && message?.state === 'answered' ? answerLine(closed.reply) : undefined,
    }),
  }
}
