import { expect, test } from 'vitest'
import {
  hashOf,
  LIMIT,
  merge,
  parse,
  parseForgotten,
  promptOf,
  promptsIn,
  without,
} from '../../history.web.ts'
import type { Prompt, UserEntry } from '../../history.web.ts'

const typed = (content: unknown, extra: Partial<UserEntry> = {}, data: object = {}): UserEntry => ({
  kind: 'pi.user',
  conversationId: 7,
  data: { device: 'desktop chrome on macos', zone: 'America/New_York', ...data },
  model: [{ role: 'user', content, timestamp: 1796855018608 }],
  ...extra,
})

test('a typed prompt with string content', () => {
  expect(promptOf(typed('Tomorrow'))).toEqual({
    text: 'Tomorrow',
    conversationId: 7,
    at: 1796855018608,
  })
})

test('a typed prompt with text parts joins them and drops images', () => {
  const content = [
    { type: 'text', text: 'look at this' },
    { type: 'image', data: 'xx', mimeType: 'image/png' },
    { type: 'text', text: 'and fix it' },
  ]
  expect(promptOf(typed(content))?.text).toBe('look at this\nand fix it')
})

test('what was typed wins over a /skill: expansion', () => {
  expect(
    promptOf(typed('<skill body>\nreview it', {}, { typed: '/skill:review review it' }))?.text,
  ).toBe('/skill:review review it')
})

test('entries a person did not send, other kinds and empty text are skipped', () => {
  expect(promptOf({ ...typed('from an agent'), data: { zone: 'UTC' } })).toBe(undefined)
  expect(promptOf({ ...typed('no data'), data: undefined })).toBe(undefined)
  expect(promptOf(typed('hi', { kind: 'pi.assistant' }))).toBe(undefined)
  expect(promptOf(typed('   '))).toBe(undefined)
  expect(promptOf(typed([{ type: 'image', data: 'xx' }]))).toBe(undefined)
  expect(promptOf(typed('no time', { model: [{ role: 'user', content: 'x' }] }))).toBe(undefined)
})

test('promptsIn keeps transcript order', () => {
  const found = promptsIn([
    typed('one'),
    { kind: 'pi.assistant', conversationId: 7 },
    typed('two', { model: [{ role: 'user', content: 'two', timestamp: 2 }] }),
  ])
  expect(found.map((prompt) => prompt.text)).toEqual(['one', 'two'])
})

const at = (text: string, time: number, conversationId = 1): Prompt => ({
  text,
  at: time,
  conversationId,
})

test('merge keeps one item per trimmed text, the newest, newest first', () => {
  const merged = merge(
    [at('fix it', 10, 1), at('ship it', 20)],
    [at('  fix it ', 30, 2), at('fix it', 5)],
  )
  expect(merged).toEqual([at('fix it', 30, 2), at('ship it', 20)])
})

test('merge caps the history at the newest 500', () => {
  const many = Array.from({ length: LIMIT + 20 }, (_, index) => at(`prompt ${index}`, index))
  const merged = merge([], many)
  expect(merged.length).toBe(LIMIT)
  expect(merged[0].text).toBe(`prompt ${LIMIT + 19}`)
  expect(merged.at(-1)!.text).toBe('prompt 20')
})

test('parse reads stored history and drops anything malformed', () => {
  expect(parse(null)).toEqual([])
  expect(parse('not json')).toEqual([])
  expect(parse('{"text":"x"}')).toEqual([])
  expect(parse(JSON.stringify([at('ok', 1), { text: 'bad' }, at('ok', 3)]))).toEqual([at('ok', 3)])
})

test('parse keeps only the three fields of each item', () => {
  const stored =
    '[{"text":"ok","conversationId":1,"at":1,"extra":"xxxx","__proto__":{"polluted":true}}]'
  expect(parse(stored)).toEqual([at('ok', 1)])
  expect(({} as Record<string, unknown>).polluted).toBe(undefined)
  expect(Object.keys(parse(stored)[0])).toEqual(['text', 'conversationId', 'at'])
})

test('without drops a deleted text up to its time, and keeps a later send of it', () => {
  const forgotten = [{ hash: hashOf('secret token'), at: 5 }]
  expect(without([at('secret token', 5), at('keep', 4)], forgotten)).toEqual([at('keep', 4)])
  expect(without([at('secret token', 3)], forgotten)).toEqual([])
  expect(without([at('secret token', 9)], forgotten)).toEqual([at('secret token', 9)])
})

test('parseForgotten drops anything malformed', () => {
  expect(parseForgotten(null)).toEqual([])
  expect(parseForgotten('{}')).toEqual([])
  expect(
    parseForgotten(JSON.stringify([{ hash: 'a', at: 1 }, { hash: 2, at: 1 }, { hash: 'b' }])),
  ).toEqual([{ hash: 'a', at: 1 }])
})
