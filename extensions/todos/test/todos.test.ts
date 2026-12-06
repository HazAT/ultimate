import type {
  ConversationId,
  GenerationHooks,
  SubmissionDraft,
  Tx,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { expect, it } from 'vitest'
import todosExtension, {
  actions,
  add,
  DONE_LIMIT,
  mark,
  noteFor,
  Todos,
  update,
} from '../server.ts'
import type { TodosService } from '../api.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'

const ULTIMATE = 5 as ConversationId

/** A transaction over plain documents, keyed by kind and conversation; @ultimate is conversation 5. */
function fakeTx() {
  const docs = new Map<string, object>()
  return {
    docs,
    tx: {
      doc: async (
        { definition: def }: { definition: { kind: string; initial: () => object } },
        id: number,
      ) => {
        const key = `${def.kind}:${id}`
        if (!docs.has(key))
          docs.set(
            key,
            def.kind === 'ultimate.standing-agents' ? { ultimate: ULTIMATE } : def.initial(),
          )
        return docs.get(key)
      },
    } as unknown as Tx,
  }
}
const list = async (tx: Tx) => (await tx.doc(Todos, 1 as ConversationId)).items

it('adds to-dos by owner and refuses empty text or an unknown owner', async () => {
  const { tx } = fakeTx()
  expect(await add(tx, '  Deploy fleet  ', 'ultimate')).toMatchObject({
    id: 1,
    text: 'Deploy fleet',
  })
  expect(await add(tx, 'Rotate the key', 'user')).toMatchObject({ id: 2, owner: 'user' })
  await expect(add(tx, ' ', 'user')).rejects.toThrow('nonempty')
  await expect(add(tx, 'x', 'lander')).rejects.toThrow('owner')
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1, 2])
})

it('adds through TodosApi once per key, even after the to-do left the list', async () => {
  const { tx } = fakeTx()
  let service: TodosService | undefined
  todosExtension(
    createTestExtensionHost({
      implement: (_api: unknown, value: TodosService) => (service = value),
      harness: () => ({ commit: (fn: (tx: Tx) => unknown) => fn(tx) }),
    }),
  )
  const first = await service!.add({ text: 'Call back', owner: 'user', key: 'mail-42' })
  expect(first).toMatchObject({ id: 1, text: 'Call back', owner: 'user' })
  expect(await service!.add({ text: 'Call back', owner: 'user', key: 'mail-42' })).toEqual(first)
  expect((await list(tx)).map((todo) => todo.id)).toEqual([1])
  // Ticked out of the list: the key still returns the to-do as it was added, and adds nothing.
  ;(await tx.doc(Todos, 1 as ConversationId)).items = []
  expect(await service!.add({ text: 'Call back', owner: 'user', key: 'mail-42' })).toEqual(first)
  expect(await list(tx)).toEqual([])
})

it('ticks and reopens a to-do, keeping only the newest done ones', async () => {
  const { tx } = fakeTx()
  for (let i = 0; i < DONE_LIMIT + 2; i++) await add(tx, `t${i}`, 'ultimate')
  const first = await mark(tx, 1, true)
  expect(first.done).toBeTypeOf('number')
  expect((await mark(tx, 1, false)).done).toBeUndefined()
  // Everything but the last was ticked long ago, in id order; ticking the last drops the two oldest ticks.
  for (const todo of (await list(tx)).slice(0, -1)) todo.done = todo.id
  await mark(tx, DONE_LIMIT + 2, true)
  const ids = (await list(tx)).map((todo) => todo.id)
  expect(ids).toEqual(Array.from({ length: DONE_LIMIT }, (_, i) => i + 3))
  await expect(mark(tx, 999, true)).rejects.toThrow('No to-do 999')
})

it('updates an open to-do in place, refusing unknown ids, bad text and done ones', async () => {
  const { tx } = fakeTx()
  const added = await add(tx, 'Log in at the old address', 'ultimate')
  const updated = await update(tx, added.id, '  Log in at the new address  ')
  expect(updated).toMatchObject({
    id: added.id,
    text: 'Log in at the new address',
    owner: added.owner,
    at: added.at,
  })
  expect(await list(tx)).toEqual([updated])
  await expect(update(tx, 999, 'Nope')).rejects.toThrow('No to-do 999')
  await expect(update(tx, added.id, ' ')).rejects.toThrow('nonempty')
  await expect(update(tx, added.id, 'x'.repeat(301))).rejects.toThrow('at most 300')
  await mark(tx, added.id, true)
  await expect(update(tx, added.id, 'Too late')).rejects.toThrow('already done')
})

it('tells @ultimate the open list only when it changed', async () => {
  const { tx } = fakeTx()
  const content = async () => (await noteFor(tx, ULTIMATE, 0))?.entries[0].model[0].content
  expect(await content()).toBeUndefined()
  await add(tx, 'Mine', 'ultimate')
  await add(tx, 'Theirs', 'user')
  expect(await content()).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine\nThe user's:\n- 2: Theirs",
  )
  expect(await content()).toBeUndefined()
  await update(tx, 1, 'Mine, now cheaper')
  expect(await content()).toBe(
    "Open to-dos (todo tool: done when finished):\nYours:\n- 1: Mine, now cheaper\nThe user's:\n- 2: Theirs",
  )
  expect(await content()).toBeUndefined()
  await mark(tx, 1, true)
  await mark(tx, 2, true)
  expect(await content()).toBe('No to-dos are open.')
  expect(await content()).toBeUndefined()
})

it("keeps the todo tool to @ultimate and the note to @ultimate's inputs", async () => {
  const { tx } = fakeTx()
  // No side-chat extension installed: every caller acts as itself.
  const extension = todosExtension(
    createTestExtensionHost({
      doc: () => undefined,
      implement: () => {},
    }),
  )
  const tool = extension.tools!.find((candidate) => candidate.name === 'todo')!
  // Models only learned the 300-character limit from a rejected call.
  expect(tool.parameters).toMatchObject({ properties: { text: { maxLength: 300 } } })
  const run = (conversationId: number, args: object) =>
    tool.execute(
      args as never,
      { conversationId, commit: (fn: (tx: Tx) => unknown) => fn(tx) } as never,
      undefined as never,
    )
  await expect(run(9, { action: 'list' })).rejects.toThrow('Only @ultimate')
  expect(await run(ULTIMATE, { action: 'add', text: 'Ship it', owner: 'user' })).toEqual({
    output: [{ type: 'text', text: 'Added 1 for user: Ship it' }],
  })
  expect(await run(ULTIMATE, { action: 'update', id: 1, text: 'Ship it today' })).toEqual({
    output: [{ type: 'text', text: 'Updated 1: Ship it today' }],
  })
  expect(await run(ULTIMATE, { action: 'list' })).toEqual({
    output: [{ type: 'text', text: "The user's:\n- 1: Ship it today" }],
  })
  const hooks = extension.hooks![0].handlers as GenerationHooks
  const before = (conversationId: ConversationId) =>
    hooks.beforeInput(
      {} as never,
      { tx, conversationId, agent: () => Promise.reject(new Error('Unused')) },
      BACKGROUND_CONTEXT,
    )
  expect(await before(9 as ConversationId)).toBeUndefined()
  expect(await before(ULTIMATE)).toBeDefined()
})

it('wakes @ultimate when the user ticks one of their own to-dos, once per tick', async () => {
  const { tx } = fakeTx()
  const submitted: { to: number; draft: SubmissionDraft }[] = []
  const host = createTestExtensionHost({
    harness: () => ({ commit: (fn: (tx: Tx) => unknown) => fn(tx) }),
    need: () => ({
      submitAfter: async (_tx: Tx, to: number, draft: SubmissionDraft) =>
        void submitted.push({ to, draft }),
    }),
  })
  const done = (id: number, source = 'person') =>
    actions.done({ id }, { host, by: { source } } as never)
  await add(tx, 'Replug the security key', 'user')
  await add(tx, 'Ship it', 'ultimate')
  await add(tx, 'Rotate the token', 'user')
  const ticked = await done(1)
  expect(submitted).toEqual([
    {
      to: ULTIMATE,
      draft: {
        type: 'input',
        requestId: `todos.done:1:${ticked.done}`,
        content: 'Done: to-do #1: Replug the security key',
        whenBusy: 'followUp',
      },
    },
  ])
  await done(1)
  expect(submitted[1].draft.requestId).toBe(submitted[0].draft.requestId)
  await done(2)
  await done(3, 'agent')
  expect(submitted).toHaveLength(2)
})
