import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import {
  closedItems,
  filtered,
  inboxItems,
  keyOf,
  late,
  lead,
  sectionOf,
  selectionAfterChange,
  shown,
  since,
  toRow,
  UNLOADED,
  WAIT_WARNING_AFTER_MS,
} from '../../items.web.ts'
import type { Anchor, Entry, Selection } from '../../items.web.ts'
import type { Item } from '../../refs.ts'
import type { InboxItem } from '../../points.web.ts'
import type { Message } from '../../../messages/refs.ts'

const ask = (id: number, at: number, fields: Partial<Message> = {}): Message => ({
  id,
  from: (40 + id) as ConversationId,
  to: 'user',
  text: `Question ${id}`,
  at,
  reply: true,
  state: 'delivered',
  ...fields,
})

const log = [
  ask(1, 100),
  ask(2, 200, { state: 'answered' }),
  ask(3, 300),
  ask(4, 400, { reply: false }),
  ask(5, 500, { to: 7 as ConversationId }),
  ask(6, 600, { state: 'dismissed' }),
  ask(7, 700),
]

const item = (key: string, at: number): InboxItem => ({
  key,
  at,
  tag: 'shell',
  title: key,
  pane: null,
})

it('lists the open questions to the user and the provided items, oldest first', () => {
  expect(inboxItems(log).map((entry) => entry.key)).toEqual(['message:1', 'message:3', 'message:7'])
  const merged = inboxItems(log, [[item('shell:a', 350)], [item('mail:b', 50)]])
  expect(merged.map((entry) => entry.key)).toEqual([
    'mail:b',
    'message:1',
    'message:3',
    'shell:a',
    'message:7',
  ])
})

it('moves on to the next oldest when the shown item is answered', () => {
  const before = inboxItems(log)
  const selected = { key: 'message:3', at: 300, open: true }
  expect(shown(before, null)?.key).toBe('message:1')
  expect(shown(before, selected)?.key).toBe('message:3')
  const after = inboxItems(
    log.map((m) => (m.id === 3 ? { ...m, state: 'answered' as const } : m)),
    [[item('shell:old', 200)]],
  )
  expect(shown(after, selected)?.key).toBe('message:7')
  expect(shown(after.slice(0, -1), { key: 'message:7', at: 700, open: false })?.key).toBe(
    'shell:old',
  )
  expect(shown([], selected)).toBeUndefined()
})

const step = (entries: Anchor[], selected: Selection) =>
  selectionAfterChange(entries, selected) ?? selected
const at = (key: string, time: number): Anchor => ({ key, at: time })

it('keeps the item that took the shown one’s place when a newer one arrives, mounted or not', () => {
  const [a, b, d] = [at('a', 10), at('b', 20), at('d', 40)]
  let selected = step([a, b], { key: 'c', at: 30, open: true })
  expect(selected).toEqual({ key: 'b', at: 20, open: true })
  selected = step([a, b, d], selected)
  expect(shown([a, b, d], selected)?.key).toBe('b')
})

it('waits for a linked key, then moves on from it by its real age', () => {
  const [a, b, c] = [at('a', 10), at('b', 20), at('c', 30)]
  let selected = step([a, c], { key: 'b', at: UNLOADED, open: true })
  expect(selected).toEqual({ key: 'b', at: UNLOADED, open: true })
  selected = step([a, b, c], selected)
  expect(selected).toEqual({ key: 'b', at: 20, open: true })
  selected = step([a, c], selected)
  expect(selected).toEqual({ key: 'c', at: 30, open: true })
})

it('moves forward past items of the same age', () => {
  const entries = inboxItems([], [[item('x:b', 10), item('x:a', 10), item('x:c', 20)]])
  expect(entries.map((entry) => entry.key)).toEqual(['x:a', 'x:b', 'x:c'])
  const left = entries.filter((entry) => entry.key !== 'x:b')
  expect(shown(left, { key: 'x:b', at: 10, open: false })?.key).toBe('x:c')
})

it('reads a link as a key, a plain number as a message id', () => {
  expect(keyOf('12')).toBe('message:12')
  expect(keyOf(12)).toBe('message:12')
  expect(keyOf('shell:3')).toBe('shell:3')
  expect(keyOf('')).toBeUndefined()
})

it('uses inline Markdown text for rows, without link URLs or images', () => {
  const pr = '[PR 1784](https://example.com/pr/1784)'
  const text = `**Remove the throttle: ${pr}**\n\nBody`
  const message = ask(1, 1, { text })
  expect(lead(text)).toEqual({ title: `Remove the throttle: ${pr}`, body: 'Body' })
  expect(toRow({ key: 'message:1', at: 1, message }).title).toBe('Remove the throttle: PR 1784')
  expect(
    toRow({
      key: 'shell:a',
      at: 1,
      item: { ...item('shell:a', 1), title: `${pr} ![image](https://example.com/image.png)` },
    }).title,
  ).toBe('PR 1784')
  expect(
    toRow({
      key: 'message:2',
      at: 1,
      message: ask(2, 1, { text: `## Remove the \`throttle\` _now_: ${pr}\nBody` }),
    }).title,
  ).toBe('Remove the throttle now: PR 1784')
})

it('dates each kind by what happened, and warns only about questions left waiting', () => {
  const own = (kind: Item['kind'], owner: Item['owner'] = 'user'): Entry => ({
    key: `${kind}:1`,
    at: 0,
    own: { id: 1, kind, owner, text: 'Unknown extension: health', at: 0 },
  })
  const rows = [
    toRow({ key: 'message:1', at: 0, message: ask(1, 0) }),
    toRow({ key: 'message:2', at: 0, message: ask(2, 0, { text: 'See http://localhost:5173/' }) }),
    toRow(own('notice')),
    toRow(own('failure')),
    toRow(own('todo')),
    toRow(own('todo', 'ultimate')),
    toRow({ key: 'shell:a', at: 0, item: item('shell:a', 0) }),
  ]
  expect(rows.map((row) => [row.look, row.tag])).toEqual([
    ['question', 'question'],
    ['preview', 'preview'],
    ['notice', 'notice'],
    ['failure', 'failure'],
    ['todo', 'to-do'],
    ['delegated', 'to-do · @ultimate'],
    [undefined, 'shell'],
  ])
  expect(rows.map((row) => since(row.look, 0).split(' ')[0])).toEqual([
    'Asked',
    'Asked',
    'Received',
    'Failed',
    'Added',
    'Added',
    'Waiting',
  ])
  const later = WAIT_WARNING_AFTER_MS + 1
  expect(rows.map((row) => late(row.look, 0, later))).toEqual([
    true,
    true,
    false,
    false,
    false,
    false,
    true,
  ])
  expect(late('question', 0, WAIT_WARNING_AFTER_MS)).toBe(false)
})

it('shows a question’s gist as plain text', () => {
  const message = ask(1, 0, {
    questions: [{ text: '**Pick a release window**', kind: 'text' }],
  })
  expect(toRow({ key: 'message:1', at: 0, message }).gist).toBe('Pick a release window')
})

it('lists what the user closed by when, with the latest answer, and leaves out what closed itself', () => {
  const reply = (id: number, re: number, fields: Partial<Message> = {}) =>
    ask(id, id * 100, { from: 'user', to: 9 as ConversationId, re, text: 'As sent', ...fields })
  const messages = [
    ask(1, 100, { state: 'answered', text: 'See http://localhost:5173/' }),
    ask(2, 200, { state: 'answered' }),
    ask(3, 300, { state: 'dismissed' }),
    ask(4, 400, { state: 'dismissed', closed: { replacedBy: 5 } }),
    ask(5, 500, { state: 'dismissed', closed: { concluded: true } }),
    ask(6, 600),
    reply(11, 2),
    reply(12, 3, { dismissed: true }),
    reply(13, 1, { dismissed: true }),
    reply(14, 1, {
      response: { answers: [{ question: 'Which?', answer: ['Red', 'Blue'] }], note: 'Not green' },
    }),
  ]
  const own = (id: number, kind: Item['kind'], owner: Item['owner'], done?: number): Item => ({
    id,
    kind,
    owner,
    text: `Item ${id}`,
    at: id,
    ...(done === undefined ? {} : { done }),
  })
  const closed = closedItems(messages, [
    own(1, 'todo', 'user', 1350),
    own(2, 'todo', 'ultimate', 1250),
    own(3, 'notice', 'user', 1150),
    own(4, 'failure', 'ultimate', 1050),
    own(5, 'todo', 'user'),
  ])
  const keys = (filter: Parameters<typeof filtered>[1]) =>
    filtered(closed, filter).map((entry) => `${sectionOf(entry)} ${entry.key}`)
  expect(keys('all')).toEqual([
    'answered message:1',
    'completed todo:1',
    'dismissed message:3',
    'dismissed notice:3',
    'answered message:2',
  ])
  expect(keys('question')).toEqual([
    'answered message:1',
    'dismissed message:3',
    'answered message:2',
  ])
  expect(keys('todo')).toEqual(['completed todo:1', 'completed todo:2'])
  const rows = closed.map(toRow)
  expect(rows[0]).toMatchObject({
    at: 1400,
    tag: 'question',
    answer: 'Red, Blue · Not green',
    closed: 'Answered',
  })
  expect(rows.find((row) => row.message === 2)?.answer).toBe('As sent')
  expect(rows.find((row) => row.message === 3)?.answer).toBeUndefined()
})
