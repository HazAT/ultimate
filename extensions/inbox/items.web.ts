import type { ConversationId } from '@earendil-works/pi-durable'
import type { Nodes } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { closedWord, openQuestion } from '../../lib/message-state.shared.ts'
import type { Message } from '../messages/refs.ts'
import type { InboxItem, InboxSource } from './points.web.ts'
import type { Item } from './refs.ts'

export const SURFACE = 'board'
export const SELECTED = 'ext.board.selected'
export const FILTER = 'ext.board.filter'
export const OLDER = 'ext.board.older'
export const DISMISSED = 'ext.board.dismissed'
export const OWNER = 'ext.board.owner'
export const WAIT_WARNING_AFTER_MS = 60 * 60_000
export const amber = 'text-amber-700 dark:text-amber-300'

export type Anchor = { key: string; at: number; urgent?: true }
export type Selection = (Anchor & { open: boolean }) | null
export type Entry = Anchor & { source?: InboxSource; dismissed?: true } & (
    | { message: Message; item?: undefined; own?: undefined }
    | { item: InboxItem; message?: undefined; own?: undefined }
    | { own: Item; message?: undefined; item?: undefined }
  )
export const filters = ['all', 'question', 'todo'] as const
export type Filter = (typeof filters)[number]
export const asFilter = (stored: string): Filter =>
  filters.find((filter) => filter === stored) ?? 'all'
type Sender = { conversation?: ConversationId; from?: string }
export type Place = {
  label: string
  offline: boolean
  conversation?: ConversationId
  title?: string
}
export type Row = Anchor &
  Sender & {
    source?: Place
    tag: string
    title: string
    gist?: string
    more?: number
    message?: number
    look?: Look
    quiet?: true
  }
export type Answered = Sender & { id: number; at: number; title: string }

const messageKey = (id: number) => `message:${id}`
const scoped = (source: InboxSource | undefined, key: string) =>
  source ? `${source.key}/${key}` : key
const urgency = (urgent: boolean | undefined) => (urgent ? { urgent: true as const } : {})

export const anchorOf = (entry: Anchor): Anchor => ({
  key: entry.key,
  at: entry.at,
  ...urgency(entry.urgent),
})

export function keyOf(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? messageKey(value) : undefined
  if (typeof value !== 'string' || !value) return undefined
  return /^\d+$/.test(value) ? messageKey(Number(value)) : value
}

const questionKinds = new Set<string>(['choice', 'multi', 'confirm', 'text', 'scale'])
const usableText = (message: Message) =>
  typeof message.text === 'string' && message.text.trim() !== ''

export const knownShape = (message: Message) =>
  usableText(message) &&
  (message.questions === undefined ||
    (Array.isArray(message.questions) &&
      message.questions.every(
        (question) => questionKinds.has(question.kind) && typeof question.text === 'string',
      )))

export const messageText = (message: Message) => (usableText(message) ? message.text : '')

const questions = (messages: readonly Message[], source?: InboxSource): Entry[] =>
  messages
    .filter(openQuestion)
    .toReversed()
    .map((message) => ({
      key: scoped(source, messageKey(message.id)),
      at: message.at,
      ...urgency(message.urgent || source?.urgent),
      ...(source && { source }),
      message,
    }))

const openItems = (own: readonly Item[], source?: InboxSource): Entry[] =>
  own
    .filter((item) => item.done === undefined)
    .map((item) => ({
      key: scoped(source, `${item.kind}:${item.id}`),
      at: item.at,
      ...urgency(source?.urgent),
      ...(source && { source }),
      own: item,
    }))

const providedEntries = (provided: readonly (readonly InboxItem[])[], quiet: boolean): Entry[] =>
  provided
    .flat()
    .filter((item) => !!item.quiet === quiet)
    .map((item) => ({ key: item.key, at: item.at, item }))

export const olderItems = (provided: readonly (readonly InboxItem[])[]) =>
  providedEntries(provided, true).toSorted(byAge)

const replyTo = (messages: readonly Message[], id: number) =>
  messages.find((reply) => reply.from === 'user' && reply.re === id)

export function dismissedItems(
  localMessages: readonly Message[],
  localItems: readonly Item[],
  sources: readonly InboxSource[],
  now: number,
): Entry[] {
  const cutoff = now - 14 * 24 * 60 * 60_000
  const recent = (at: number) => at >= cutoff
  const dismissed = (
    messages: readonly Message[],
    items: readonly Item[],
    source?: InboxSource,
  ): Entry[] => [
    ...messages.flatMap((message) => {
      if (message.to !== 'user' || message.state !== 'dismissed') return []
      const at = replyTo(messages, message.id)?.at ?? message.at
      return recent(at)
        ? [
            {
              key: scoped(source, messageKey(message.id)),
              at,
              source,
              message,
              dismissed: true as const,
            },
          ]
        : []
    }),
    ...items.flatMap((own) =>
      own.kind !== 'todo' && own.done !== undefined && recent(own.done)
        ? [
            {
              key: scoped(source, `${own.kind}:${own.id}`),
              at: own.done,
              source,
              own,
              dismissed: true as const,
            },
          ]
        : [],
    ),
  ]
  return [
    ...dismissed(localMessages, localItems),
    ...sources.flatMap((source) => dismissed(source.messages, source.items, source)),
  ].toSorted((a, b) => byAge(b, a))
}

export const inboxItems = (
  messages: readonly Message[],
  provided: readonly (readonly InboxItem[])[] = [],
  own: readonly Item[] = [],
  sources: readonly InboxSource[] = [],
): Entry[] =>
  [
    ...questions(messages),
    ...providedEntries(provided, false),
    ...openItems(own),
    ...sources.flatMap((source) => [
      ...questions(source.messages, source),
      ...openItems(source.items, source),
    ]),
  ].toSorted(inboxOrder)

export const waitsOnUser = (entry: Entry) => entry.own?.owner !== 'ultimate'

export const kindOf = (entry: Entry) => (entry.message ? 'question' : entry.own?.kind)

export type Look = 'question' | 'preview' | 'notice' | 'failure' | 'todo' | 'delegated'

export const lookOf = (entry: Entry): Look | undefined =>
  entry.message
    ? previewUrl(messageText(entry.message))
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

export const filterFor = (key: string): Filter =>
  /(?:^|\/)message:\d+$/.test(key) ? 'question' : 'all'

export const filtered = (entries: readonly Entry[], filter: Filter) =>
  filter === 'all'
    ? entries.filter((entry) => entry.dismissed || waitsOnUser(entry))
    : entries.filter((entry) => kindOf(entry) === filter)

const byAge = (a: Anchor, b: Anchor) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
const inboxOrder = (a: Anchor, b: Anchor) => Number(!!b.urgent) - Number(!!a.urgent) || byAge(a, b)

export function shown<T extends Anchor>(entries: readonly T[], selected: Selection): T | undefined {
  if (!selected) return entries[0]
  return (
    entries.find((entry) => entry.key === selected.key) ??
    entries.find((entry) => inboxOrder(entry, selected) > 0) ??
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
  if (entry)
    return entry.at === selected.at && !!entry.urgent === !!selected.urgent
      ? undefined
      : { ...anchorOf(entry), open: selected.open }
  const linkStillLoading = selected.at === UNLOADED
  if (linkStillLoading) return undefined
  const successor = shown(entries, selected)
  return successor && { ...anchorOf(successor), open: selected.open }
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
  entry.dismissed
    ? 'dismissed'
    : entry.message
      ? previewUrl(messageText(entry.message))
        ? 'preview'
        : 'question'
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

export const placeOf = (entry: Entry): Place | undefined => {
  const { source } = entry
  if (!source) return undefined
  const { conversation } = senderOf(entry)
  return {
    label: source.label,
    offline: source.offline !== undefined,
    ...(conversation !== undefined && { conversation, title: source.titles[conversation] }),
  }
}

export const titleOf = (entry: Entry) =>
  entry.message
    ? lead(messageText(entry.message)).title || `Message ${entry.message.id}`
    : (entry.own?.text ?? entry.item!.title)

export function toRow(entry: Entry): Row {
  const { message, item } = entry
  const asked = message && knownShape(message) ? (message.questions ?? []) : []
  const gist = message ? asked[0]?.text : item?.gist
  const source = placeOf(entry)
  return {
    ...anchorOf(entry),
    ...(source ? { source } : senderOf(entry)),
    tag: tagOf(entry),
    title: readerText(titleOf(entry)),
    gist: gist && readerText(gist),
    more: Math.max(0, asked.length - 1),
    message: message?.id,
    look: lookOf(entry),
    quiet: entry.dismissed || item?.quiet,
  }
}

export function answeredToday(messages: readonly Message[], now: number): Answered[] {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  return messages
    .filter((m) => m.to === 'user' && (m.state === 'answered' || m.state === 'dismissed'))
    .flatMap((m) => {
      const reply = replyTo(messages, m.id)
      return reply && reply.at >= midnight
        ? [
            {
              ...sender(m.from),
              id: m.id,
              at: reply.at,
              title: readerText(lead(m.text).title),
            },
          ]
        : []
    })
    .toSorted((a, b) => b.at - a.at)
}
