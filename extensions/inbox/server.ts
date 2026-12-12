import { int, obj, opt, str } from '@earendil-works/pi-schema'
import { Thread } from '../conversations/api.ts'
import { strEnum } from '../../lib/schema.ts'
import {
  defineDoc,
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject, Tx } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { implementAction } from '../../lib/actions.ts'
import {
  clearV2MigrationMarker,
  formatV2MigrationTodo,
  V2_MIGRATION_DOC_KIND,
  type V2MigrationSummary,
} from '../../lib/v2-migration.ts'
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
export const V2MigrationRecorded = defineDoc<{
  recorded?: true
  summary?: V2MigrationSummary
}>({
  kind: V2_MIGRATION_DOC_KIND,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})
const LastOpenListCommittedWithInput = defineDoc<{ key?: string }>({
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
export const docs = [Inbox, V2MigrationRecorded, OldestFirstIdempotencyReceipts]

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

const line = (item: Item) => `- ${item.id}: ${item.text}`
export function listText(items: readonly Item[]) {
  const open = items.filter((item) => item.kind === 'todo' && item.done === undefined)
  if (!open.length) return undefined
  const mine = open.filter((item) => item.owner === 'ultimate')
  const theirs = open.filter((item) => item.owner === 'user')
  return [
    ...(mine.length ? ['Yours:', ...mine.map(line)] : []),
    ...(theirs.length ? ["The user's:", ...theirs.map(line)] : []),
  ].join('\n')
}

export async function noteFor(tx: Tx, conversationId: ConversationId, now: number) {
  const items = (await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items
  const text = listText(items)
  const key = text ?? ''
  const seen = await tx.doc(LastOpenListCommittedWithInput, conversationId)
  if ((seen.key ?? '') === key) return undefined
  seen.key = key
  return {
    entries: [
      {
        kind: 'todos.note',
        data: {
          open: items.filter((item) => item.kind === 'todo' && item.done === undefined).length,
        },
        model: [
          {
            role: 'user' as const,
            content: text
              ? `Open to-dos (todo tool: done when finished):\n${text}`
              : 'No to-dos are open.',
            timestamp: now,
          },
        ],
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
  host.onOpen(async () => {
    const summary = host.v2Migration()
    if (!summary) return
    await host.harness().commit(async (tx) => {
      const state = await tx.doc(V2MigrationRecorded, ROOT_CONVERSATION_ID)
      if (state.recorded) return
      await add(tx, formatV2MigrationTodo(summary), 'ultimate')
      state.recorded = true
      state.summary = summary
    }, context)
    await clearV2MigrationMarker(host.home)
  })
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
        // Pi upstream: @earendil-works/pi-durable@1.10.0 — patched transactional beforeInput hook.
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
            return listText((await tx.doc(Inbox, ROOT_CONVERSATION_ID)).items) ?? 'No open to-dos.'
          }, ctx)
          return { output: [{ type: 'text', text }] }
        },
      }),
    ],
  })
}
