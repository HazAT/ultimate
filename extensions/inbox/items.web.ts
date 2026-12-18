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
export type Entry = Anchor &
  (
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
  }
export type Answered = Sender & { id: number; at: number; title: string }

const messageKey = (id: number) => `message:${id}`

export function keyOf(value: unknown): string | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? messageKey(value) : undefined
  if (typeof value !== 'string' || !value) return undefined
  return /^\d+$/.test(value) ? messageKey(Number(value)) : value
}

export function messageIdOf(key: string): number | undefined {
  const match = /^message:(\d+)$/.exec(key)
  if (!match) return undefined
  const id = Number(match[1])
  return Number.isSafeInteger(id) ? id : undefined
}

export const inboxItems = (
  messages: readonly Message[],
  provided: readonly (readonly InboxItem[] | undefined)[] = [],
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
    ...provided
      .flatMap((items) => items ?? [])
      .map((item) => ({ key: item.key, at: item.at, item })),
    ...own
      .filter((item) => item.done === undefined)
      .map((item) => ({
        key: `${item.kind}:${item.id}`,
        at: item.at,
        own: item,
      })),
  ].toSorted(byAge)

export const waitsOnUser = (entry: Entry) => entry.own?.owner !== 'ultimate'

export const kindOf = (entry: Entry) => (entry.message ? 'question' : entry.own?.kind)

export type Look = 'question' | 'preview' | 'notice' | 'failure' | 'todo' | 'delegated'

export const lookOf = (entry: Entry): Look | undefined =>
  entry.message
    ? previewUrl(entry.message.text)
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

export function filterFor(key: string, current: Filter = 'all', entry?: Entry): Filter {
  if (entry) {
    if (entry.own?.owner === 'ultimate') return 'todo'
    if (current === 'all' || kindOf(entry) === current) return current
    return 'all'
  }
  if (current === 'question' && key.startsWith('message:')) return 'question'
  if (current === 'todo' && key.startsWith('todo:')) return 'todo'
  return 'all'
}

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

export type SelectionView<T extends Anchor = Entry> =
  | { kind: 'item'; entry: T }
  | { kind: 'loading'; key?: string }
  | { kind: 'missing'; key: string }
  | { kind: 'empty' }

export function selectionView<T extends Anchor>(
  entries: readonly T[],
  selected: Selection,
  settled = true,
): SelectionView<T> {
  if (selected) {
    const exact = entries.find((entry) => entry.key === selected.key)
    if (exact) return { kind: 'item', entry: exact }
    if (!settled) return { kind: 'loading', key: selected.key }
    if (selected.at === UNLOADED) return { kind: 'missing', key: selected.key }
  }
  const fallback = shown(entries, selected)
  if (fallback) return { kind: 'item', entry: fallback }
  return settled ? { kind: 'empty' } : { kind: 'loading' }
}

export function selectionAfterChange(
  entries: readonly Anchor[],
  selected: Selection,
  settled = true,
): Selection | undefined {
  if (!selected) return undefined
  const entry = entries.find((candidate) => candidate.key === selected.key)
  if (entry) return entry.at === selected.at ? undefined : { ...selected, at: entry.at }
  if (!settled) return undefined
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
    ? previewUrl(entry.message.text)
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

export const titleOf = (entry: Entry) =>
  entry.message ? lead(entry.message.text).title : (entry.own?.text ?? entry.item!.title)

export function toRow(entry: Entry): Row {
  const { key, at, message, item } = entry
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
