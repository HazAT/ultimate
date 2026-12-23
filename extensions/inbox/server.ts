import { int, obj, opt, str } from '@earendil-works/pi-schema'
import { Thread } from '../conversations/api.ts'
import { queuedHeadWrites } from '../../lib/context-head.ts'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject, SubmissionId, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import { NoticeEvent } from '../../shared/events.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { Standing } from '../subagents/api.ts'
import { RunFailed } from './api.ts'
import { AddAction, InboxDoc, DoneAction } from './refs.ts'
import type { Item } from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const DONE_LIMIT = 50
const TEXT_CHARS = 300
const KEY_CHARS = 200
export const KEY_LIMIT = 500

export const Inbox = defineDoc<{ next: number; items: Item[] }>({
  kind: InboxDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 2,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ next: 1, items: [] }),
  migrate: (value) => ({
    next: value.next as number,
    items: (value.items as JsonObject[]).map((item) => ({ kind: 'todo', ...item }) as Item),
  }),
})
const V2MigrationRecord = defineDoc<{ recorded?: true; summary?: JsonObject }>({
  kind: 'v2.migration',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
type Told = Pick<Item, 'id' | 'text' | 'owner'>
export const LastOpenListCommittedWithInput = defineDoc<{
  key?: string
  told?: Told[]
  head?: number
  queuedHeads?: SubmissionId[]
}>({
  kind: 'todos.seen',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
const OldestFirstIdempotencyReceipts = defineDoc<{ keys: { key: string; item: Item }[] }>({
  kind: 'inbox.keys',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ keys: [] }),
})
export const docs = [Inbox, V2MigrationRecord, OldestFirstIdempotencyReceipts]

const OWNERS = ['user', 'ultimate'] as const

const checkedText = (text: unknown): string => {
  if (typeof text !== 'string' || !text.trim()) throw new Error('text must be nonempty')
  if (text.trim().length > TEXT_CHARS)
    throw new Error(`text must be at most ${TEXT_CHARS} characters`)
  return text.trim()
}

export async function add(tx: Tx, text: unknown, owner: unknown, key?: unknown): Promise<Item> {
  if (key !== undefined && key !== null) {
    if (typeof key !== 'string' || !key || key.length > KEY_CHARS)
      throw new Error(`key must be a nonempty string of at most ${KEY_CHARS} characters`)
    const receipts = await tx.doc(OldestFirstIdempotencyReceipts, ROOT_CONVERSATION_ID)
    const known = receipts.keys.find((receipt) => receipt.key === key)
    if (known) {
      const current = (await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items.find(
        (item) => item.id === known.item.id,
      )
      return copyBeyondTransaction(current ?? known.item)
    }
    const item = await add(tx, text, owner)
    receipts.keys.push({ key, item: copyBeyondTransaction(item) })
    receipts.keys.splice(0, receipts.keys.length - KEY_LIMIT)
    return item
  }
  const trimmed = checkedText(text)
  if (!OWNERS.includes(owner as Item['owner']))
    throw new Error("owner must be 'user' or 'ultimate'")
  return append(tx, { kind: 'todo', text: trimmed, owner: owner as Item['owner'] })
}

export async function append(
  tx: Tx,
  item: Pick<Item, 'kind' | 'text' | 'owner' | 'conversation'>,
): Promise<Item> {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const added: Item = { ...item, id: inbox.next++, at: Date.now() }
  inbox.items.push(added)
  return copyBeyondTransaction(added)
}

const copyBeyondTransaction = (item: Item): Item => ({ ...item })

export async function notice(tx: Tx, text: string) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const shown = text.slice(0, TEXT_CHARS)
  const sameNoticeStillOpen = inbox.items.some(
    (item) => item.kind === 'notice' && item.done === undefined && item.text === shown,
  )
  if (!sameNoticeStillOpen) await append(tx, { kind: 'notice', text: shown, owner: 'user' })
}

export async function mark(tx: Tx, id: unknown) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const item = inbox.items.find((candidate) => candidate.id === id)
  if (!item) throw new Error(`No inbox item ${String(id)}`)
  item.done ??= Date.now()
  const olderDoneIds = new Set(
    inbox.items
      .filter((candidate) => candidate.done !== undefined)
      .toSorted((a, b) => b.done! - a.done!)
      .slice(DONE_LIMIT)
      .map((candidate) => candidate.id),
  )
  inbox.items = inbox.items.filter((candidate) => !olderDoneIds.has(candidate.id))
  return copyBeyondTransaction(item)
}

export async function update(tx: Tx, id: unknown, text: unknown) {
  const inbox = await tx.doc(Inbox, ROOT_CONVERSATION_ID)
  const item = inbox.items.find((candidate) => candidate.id === id && candidate.kind === 'todo')
  if (!item) throw new Error(`No to-do ${String(id)}`)
  if (item.done !== undefined) throw new Error(`To-do ${item.id} is already done`)
  item.text = checkedText(text)
  return copyBeyondTransaction(item)
}

const openTodos = (items: readonly Item[]) =>
  items.filter((item) => item.kind === 'todo' && item.done === undefined)
const line = (item: Told) => `- ${item.id}: ${item.text}`
export function listText(open: readonly Told[]) {
  const mine = open.filter((item) => item.owner === 'ultimate')
  const theirs = open.filter((item) => item.owner === 'user')
  return [
    ...(mine.length ? ['Yours:', ...mine.map(line)] : []),
    ...(theirs.length ? ["The user's:", ...theirs.map(line)] : []),
  ].join('\n')
}

function noteText(open: readonly Told[], told: readonly Told[], toldInThisContext: boolean) {
  const closed = told.filter((before) => !open.some((item) => item.id === before.id))
  const done = closed.length ? [`Done: ${closed.map((item) => item.id).join(', ')}`] : []
  if (!open.length) return [...done, 'No to-dos are open.'].join('\n')
  if (!toldInThisContext || !told.length)
    return `Open to-dos (todo tool: done when finished):\n${listText(open)}`
  const textTold = new Map(told.map((item) => [item.id, item.text]))
  const changed = open.filter((item) => textTold.get(item.id) !== item.text)
  return [
    `To-dos changed (${open.length} open; those not listed here are as before):`,
    ...(changed.length ? [listText(changed)] : []),
    ...done,
  ].join('\n')
}

export async function noteFor(tx: Tx, conversationId: ConversationId, now: number) {
  const open = openTodos((await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items)
  const key = listText(open)
  const seen = await tx.doc(LastOpenListCommittedWithInput, conversationId)
  const seenKey = seen.key ?? ''
  if (!key && !seenKey) return undefined
  const marker = await tx.latestHeadMarker(conversationId)
  const head = marker?.id ?? 0
  const queuedHeads = (await queuedHeadWrites(tx, conversationId))
    .filter(({ head: start }) => typeof start !== 'number' || start >= (marker?.head ?? 0))
    .map((write) => write.id)
  const placedWithLastNote = await Promise.all(
    (seen.queuedHeads ?? []).map(async (id) => (await tx.submission(id))?.entry),
  )
  const told = seen.told ?? []
  const toldInThisContext =
    !queuedHeads.length &&
    (seen.head === head || placedWithLastNote.some((entry) => entry === head)) &&
    listText(told) === seenKey
  if (toldInThisContext && seenKey === key) return undefined
  const content = noteText(open, told, toldInThisContext)
  Object.assign(seen, {
    key,
    told: open.map(({ id, text, owner }) => ({ id, text, owner })),
    head,
    queuedHeads,
  })
  return {
    entries: [
      {
        kind: 'todos.note',
        data: { open: open.length },
        model: [{ role: 'user' as const, content, timestamp: now }],
      },
    ],
  }
}

const field = (args: unknown, name: string) =>
  args && typeof args === 'object' ? (args as Record<string, unknown>)[name] : undefined

export const actions = {
  add: implementAction(AddAction, (args, { host }) =>
    host
      .harness()
      .commit(
        (tx) => add(tx, field(args, 'text'), field(args, 'owner'), field(args, 'key')),
        context,
      ),
  ),
  done: implementAction(DoneAction, (args, { host }) =>
    host.harness().commit((tx) => mark(tx, field(args, 'id')), context),
  ),
}

const callerIsUltimate = async (tx: Tx, id: ConversationId) =>
  (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate ===
  ((await tx.doc(Thread, id)).root ?? id)

export default function inboxExtension(host: ExtensionHost) {
  host.react('notices', [NoticeEvent], (tx, { data }) => notice(tx, data.message), {
    from: 'now',
  })
  host.react(
    'failures',
    [RunFailed],
    async (tx, { data }) =>
      void (await append(tx, {
        kind: 'failure',
        text: data.text.slice(0, TEXT_CHARS),
        owner: data.owner,
        conversation: data.conversation,
      })),
  )
  return defineExtension({
    name: 'inbox',
    hooks: [
      hook(GenerationTask, {
        // Pi upstream: @earendil-works/pi-durable@1.11.0 — patched transactional beforeInput hook.
        beforeInput: async function cachePreservingInputNote(_input, { tx, conversationId }) {
          return (await callerIsUltimate(tx, conversationId))
            ? noteFor(tx, conversationId, Date.now())
            : undefined
        },
      }),
    ],
    tools: [
      defineTool({
        name: 'todo',
        deferred: true,
        description: `The project's to-dos on the inbox, owned by you ('ultimate') or the user ('user'): add {text, owner}, done {id}, update {id, text} for an open one, list. text is one line of at most ${TEXT_CHARS} characters; keep detail elsewhere. Keep open loops here, not in codemode store; the user sees and ticks them on the Inbox beside their open questions, so never add a to-do for a question. Other projects read the inbox with ultimate.doc('todos', 1, {project}) and ask you to add through message {to: 'project:<name>'}.`,
        parameters: obj({
          action: strEnum(['add', 'done', 'list', 'update']),
          text: opt(str({ maxLength: TEXT_CHARS })),
          owner: opt(strEnum(['user', 'ultimate'])),
          id: opt(int({ minimum: 1 })),
        }),
        execute: async function executeOnceWithoutReplay(args, api, ctx) {
          const text = await api.commit(async (tx) => {
            if (!(await callerIsUltimate(tx, api.conversationId)))
              throw new Error(
                'Only @ultimate keeps the to-dos; ask @ultimate to add one (message, reply: false).',
              )
            if (args.action === 'add') {
              const todo = await add(tx, args.text, args.owner)
              return `Added ${todo.id} for ${todo.owner}: ${todo.text}`
            }
            if (args.action === 'done') {
              const todo = await mark(tx, args.id)
              return `Done ${todo.id}: ${todo.text}`
            }
            if (args.action === 'update') {
              const todo = await update(tx, args.id, args.text)
              return `Updated ${todo.id}: ${todo.text}`
            }
            return (
              listText(openTodos((await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items)) ||
              'No open to-dos.'
            )
          }, ctx)
          return { output: [{ type: 'text', text }] }
        },
      }),
    ],
  })
}
