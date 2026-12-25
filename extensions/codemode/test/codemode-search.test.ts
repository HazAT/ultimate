import { createModels } from '@earendil-works/pi-ai/models'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { nextTurn } from '../../../lib/timers.shared.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

let storage: MemoryStorage
let harness: Harness
beforeEach(async () => {
  storage = new MemoryStorage()
  harness = await Harness.open(
    storage,
    { models: createModels(), registry: createRegistry() },
    context,
  )
})
afterEach(() => harness.close(context))

const append = (conversation: ConversationId, count = 1) =>
  harness.commit(async (tx) => {
    const ids = []
    for (let i = 0; i < count; i++)
      ids.push((await tx.appendEntry(conversation, { kind: 'note', data: 'needle' })).id)
    return ids
  }, context)
const search = (options: { conversationId?: number }, signal = new AbortController().signal) =>
  actions.read({ op: 'search', args: ['needle', { limit: 1000, ...options }] }, {
    host: createTestExtensionHost({ harness: () => harness }),
    signal,
  } as ActionContext)

it('lets queued work run between pages of a search, so a cancellation stops it', async () => {
  const root = await harness.root(context)
  await append(root.id, 101)
  const caller = new AbortController()
  const scan = storage.scanEntries.bind(storage)
  let pages = 0
  storage.scanEntries = (...args) => {
    if (++pages === 1) nextTurn(() => caller.abort(new Error('Search cancelled')))
    return scan(...args)
  }
  await expect(search({}, caller.signal)).rejects.toThrow('Search cancelled')
  expect(pages).toBe(1)
})

it('finds an inherited entry once in the whole history, and in a fork searched by id', async () => {
  const root = await harness.root(context)
  const [shared] = await append(root.id)
  const fork = await root.fork(shared, { ownership: { kind: 'ownerless' } }, context)
  const [later] = await append(root.id)
  const [own] = await append(fork.id)
  const nested = await fork.fork(shared, { ownership: { kind: 'ownerless' } }, context)
  const [deepest] = await append(nested.id)
  const hit = (conversation: number, id: number) => expect.objectContaining({ conversation, id })
  expect(await search({})).toEqual([
    hit(root.id, later),
    hit(root.id, shared),
    hit(fork.id, own),
    hit(nested.id, deepest),
  ])
  expect(await search({ conversationId: fork.id })).toEqual([
    hit(fork.id, own),
    hit(root.id, shared),
  ])
})
