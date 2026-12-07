import type { ConversationId } from '@earendil-works/pi-durable'
import type { Nodes } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { closedWord, openQuestion } from '../../lib/message-state.shared.ts'
import type { Message } from '../messages/refs.ts'
import type { InboxItem } from './points.web.ts'

export const SURFACE = 'inbox'
export const SELECTED = 'ext.inbox.selected'
export const WAIT_WARNING_AFTER_MS = 60 * 60_000
export const amber = 'text-amber-700 dark:text-amber-300'

export type Anchor = { key: string; at: number; settledAt?: number }
export type Selection = (Anchor & { open: boolean }) | null
export type Entry = Anchor &
  ({ message: Message; item?: undefined } | { item: InboxItem; message?: undefined })
type Sender = { conversation?: ConversationId; from?: string }
export type Row = Anchor &
  Sender & {
    tag: string
    title: string
    gist?: string
    more?: number
    message?: number
    settled?: InboxItem['settled']
  }
export type Answered = Sender & { id: number; at: number; title: string }

const messageKey = (id: number) => `message:${id}`

export function keyOf(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? messageKey(value) : undefined
  if (typeof value !== 'string' || !value) return undefined
  return /^\d+$/.test(value) ? messageKey(Number(value)) : value
}

export const inboxItems = (
  messages: readonly Message[],
  provided: readonly (readonly InboxItem[])[] = [],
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
    ...provided
      .flat()
      .map((item) => ({ key: item.key, at: item.at, settledAt: item.settled?.at, item })),
  ].toSorted(byDisplayOrder)

const byAge = (a: Anchor, b: Anchor) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

function byDisplayOrder(a: Anchor, b: Anchor) {
  if (a.settledAt === undefined) return b.settledAt === undefined ? byAge(a, b) : -1
  if (b.settledAt === undefined) return 1
  return b.settledAt - a.settledAt || byAge(a, b)
}

export const selectAnchor = ({ key, at, settledAt }: Anchor, open: boolean): Selection => ({
  key,
  at,
  ...(settledAt === undefined ? {} : { settledAt }),
  open,
})

export function shown<T extends Anchor>(entries: readonly T[], selected: Selection): T | undefined {
  if (!selected) return entries[0]
  const exact = entries.find((entry) => entry.key === selected.key)
  if (exact) return exact
  const group = entries.filter(
    (entry) => (entry.settledAt === undefined) === (selected.settledAt === undefined),
  )
  return (
    group.find((entry) => byDisplayOrder(entry, selected) > 0) ??
    group.at(-1) ??
    (selected.settledAt === undefined ? entries[0] : entries.at(-1))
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
    return entry.at === selected.at && entry.settledAt === selected.settledAt
      ? undefined
      : selectAnchor(entry, selected.open)
  const linkStillLoading = selected.at === UNLOADED
  if (linkStillLoading) return undefined
  const successor = shown(entries, selected)
  return successor && selectAnchor(successor, selected.open)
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
  entry.message ? (previewUrl(entry.message.text) ? 'preview' : 'question') : entry.item.tag

const sender = (from: Message['from'] | undefined): Sender =>
  typeof from === 'number' ? { conversation: from } : { from }

export const senderOf = (entry: Entry): Sender =>
  sender(entry.message ? entry.message.from : entry.item.conversation)

export function toRow(entry: Entry): Row {
  const { key, at, settledAt, message, item } = entry
  return {
    key,
    at,
    settledAt,
    ...senderOf(entry),
    tag: tagOf(entry),
    title: readerText(message ? lead(message.text).title : item.title),
    gist: message ? message.questions?.[0]?.text : item.gist,
    more: Math.max(0, (message?.questions?.length ?? 0) - 1),
    message: message?.id,
    settled: item?.settled,
  }
}

export function answeredToday(messages: readonly Message[], now: number): Answered[] {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  return messages
    .filter((m) => m.to === 'user' && (m.state === 'answered' || m.state === 'dismissed'))
    .flatMap((m) => {
      const reply = messages.find((r) => r.from === 'user' && r.re === m.id)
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
