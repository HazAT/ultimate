import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { trim } from '../log.ts'
import type { Message } from '../refs.ts'

const branch = 9 as ConversationId
const report = (id: number): Message => ({
  id,
  from: branch,
  to: 8 as ConversationId,
  text: 'Report',
  at: id,
  reply: false,
  state: 'delivered',
})
const question = (id: number, state: Message['state']): Message => ({
  ...report(id),
  to: 'user',
  reply: true,
  state,
})
const answer = (id: number, re: number): Message => ({
  ...report(id),
  from: 'user',
  to: branch,
  re,
})
const ids = (messages: Message[]) => messages.map((message) => message.id)

it('keeps a long-waiting question with its fresh answer until both are the oldest', () => {
  const log = [question(1, 'delivered'), ...[2, 3, 4, 5].map(report)]
  trim(log, 5)
  expect(ids(log)).toEqual([1, 2, 3, 4, 5])

  log[0].state = 'answered'
  log.push(answer(6, 1))
  trim(log, 5)
  expect(ids(log)).toEqual([1, 3, 4, 5, 6])

  log.push(...[7, 8, 9, 10, 11].map(report))
  trim(log, 5)
  expect(ids(log)).toEqual([7, 8, 9, 10, 11])
})
