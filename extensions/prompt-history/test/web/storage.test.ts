import { expect, test } from 'vitest'
import type { Prompt } from '../../history.web.ts'
import { fit, forget, forgottenKey, MAX_CHARS, read, remember } from '../../storage.web.ts'
import type { Store } from '../../storage.web.ts'

const KEY = 'ultimate.ext.prompt-history'
const at = (text: string, time: number, conversationId = 1): Prompt => ({
  text,
  at: time,
  conversationId,
})

/** A storage holding `items`, counting writes. */
function storage(items: Prompt[] | null = []) {
  const values = new Map<string, string>(items ? [[KEY, JSON.stringify(items)]] : [])
  let writes = 0
  const store: Store = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      writes++
      values.set(key, value)
    },
  }
  return {
    store,
    values,
    writes: () => writes,
    saved: () => JSON.parse(values.get(KEY) ?? '[]') as Prompt[],
  }
}

test('nothing new: storage is not written', () => {
  const fake = storage([at('a', 2), at('b', 1)])
  const next = remember(fake.store, KEY, [at('a', 2), at('b', 1)], [at('b', 1)])
  expect(next).toEqual([at('a', 2), at('b', 1)])
  expect(fake.writes()).toBe(0)
})

test('a new prompt is stored, newest first', () => {
  const fake = storage([at('a', 2)])
  const next = remember(fake.store, KEY, [at('a', 2)], [at('c', 3)])
  expect(next).toEqual([at('c', 3), at('a', 2)])
  expect(fake.saved()).toEqual(next)
  expect(fake.writes()).toBe(1)
})

test("another tab's prompts are kept, not overwritten", () => {
  const fake = storage([at('from the other tab', 5), at('a', 2)])
  const next = remember(fake.store, KEY, [at('a', 2)], [at('c', 3)])
  expect(next).toEqual([at('from the other tab', 5), at('c', 3), at('a', 2)])
  expect(fake.saved()).toEqual(next)
})

test('refreshing with nothing added picks up the other tab', () => {
  const fake = storage([at('from the other tab', 5), at('a', 2)])
  expect(remember(fake.store, KEY, [at('a', 2)], [])).toEqual([
    at('from the other tab', 5),
    at('a', 2),
  ])
  expect(fake.writes()).toBe(0)
})

test('a full storage keeps the history in memory and does not throw', () => {
  const store: Store = {
    getItem: () => JSON.stringify([at('a', 2)]),
    setItem: () => {
      throw new DOMException('quota', 'QuotaExceededError')
    },
  }
  expect(remember(store, KEY, [at('a', 2)], [at('c', 3)])).toEqual([at('c', 3), at('a', 2)])
})

test('a blocked storage (reads throw, or none at all) keeps memory working', () => {
  const blocked: Store = {
    getItem: () => {
      throw new DOMException('denied', 'SecurityError')
    },
    setItem: () => expect.unreachable('no write after a failed read'),
  }
  expect(read(blocked, KEY)).toBe(undefined)
  expect(remember(blocked, KEY, [at('a', 2)], [at('c', 3)])).toEqual([at('c', 3), at('a', 2)])
  expect(remember(undefined, KEY, [], [at('c', 3)])).toEqual([at('c', 3)])
})

test('the stored JSON stays under about 1 MB by dropping the oldest prompts', () => {
  const big = 'x'.repeat(300_000)
  const fake = storage([])
  const added = [at(`${big} 1`, 1), at(`${big} 2`, 2), at(`${big} 3`, 3), at(`${big} 4`, 4)]
  const next = remember(fake.store, KEY, [], added)
  expect(next.map((prompt) => prompt.at)).toEqual([4, 3, 2])
  expect(fake.values.get(KEY)!.length <= MAX_CHARS).toBe(true)
})

test('fit counts the JSON exactly', () => {
  const items = [at('a', 2), at('b', 1)]
  const size = JSON.stringify(items).length
  expect(fit(items, size)).toEqual(items)
  expect(fit(items, size - 1)).toEqual([at('a', 2)])
  expect(fit(items, 1)).toEqual([])
})

test('one prompt too big for the cap is left out, not the history', () => {
  const huge = at('x'.repeat(200), 3)
  const items = [huge, at('a', 2), at('b', 1)]
  expect(fit(items, 100)).toEqual([at('a', 2), at('b', 1)])
  const fake = storage([at('a', 2), at('b', 1)])
  expect(remember(fake.store, KEY, [], [at('y'.repeat(MAX_CHARS), 3)])).toEqual([
    at('a', 2),
    at('b', 1),
  ])
  expect(fake.saved()).toEqual([at('a', 2), at('b', 1)])
})

test('a stored value bigger than the cap reads as empty, without parsing it', () => {
  const fake = storage([])
  fake.values.set(KEY, `[${'"x",'.repeat(MAX_CHARS / 4)}"x"]`)
  expect(read(fake.store, KEY)).toEqual([])
})

test('forget deletes one prompt and stores only its hash', () => {
  const secret = at('paste: synthetic-secret-123', 3)
  const fake = storage([secret, at('a', 2)])
  const next = forget(fake.store, KEY, [secret, at('a', 2)], secret)
  expect(next).toEqual([at('a', 2)])
  expect(fake.saved()).toEqual([at('a', 2)])
  expect(!fake.values.get(forgottenKey(KEY))!.includes('synthetic-secret')).toBe(true)
})

test('a deleted prompt stays deleted when a transcript or another tab brings it back', () => {
  const fake = storage([at('b', 3), at('a', 2)])
  forget(fake.store, KEY, [at('b', 3), at('a', 2)], at('b', 3))
  // Another tab still holds it in memory, and reopening its conversation reads it from the transcript again.
  expect(remember(fake.store, KEY, [at('b', 3), at('a', 2)], [at('b', 3)])).toEqual([at('a', 2)])
  expect(fake.saved()).toEqual([at('a', 2)])
  // Sending the same text again later brings it back.
  expect(remember(fake.store, KEY, [at('a', 2)], [at('b', 9)])).toEqual([at('b', 9), at('a', 2)])
})

test('forget with blocked storage still drops it from memory', () => {
  expect(forget(undefined, KEY, [at('b', 3), at('a', 2)], at('b', 3))).toEqual([at('a', 2)])
})
