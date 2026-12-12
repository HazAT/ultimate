import type { EntryRecord } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { handoffOf } from '../handoff.web.ts'

const row = (id: number, conversationId: number, kind: string, role?: string) =>
  ({
    id,
    conversationId,
    kind,
    ...(role ? { model: [{ role, content: '', timestamp: 0 }] } : {}),
  }) as unknown as EntryRecord

const inherited = [row(10, 1, 'pi.user', 'user'), row(11, 1, 'pi.assistant', 'assistant')]

it('reads a branch start: reset, brief, first system prompt and first answer', () => {
  const own = [
    row(20, 9, 'pi.reset'),
    row(21, 9, 'conversations.identity', 'user'),
    row(22, 9, 'board.message', 'user'),
    row(23, 9, 'pi.system', 'system'),
    row(24, 9, 'pi.assistant', 'assistant'),
    row(30, 9, 'pi.system', 'system'),
  ]
  const handoff = handoffOf([...inherited, ...own.toReversed()], 9 as never)
  expect([handoff?.reset.id, handoff?.brief.id, handoff?.system?.id, handoff?.answer?.id]).toEqual([
    20, 22, 23, 24,
  ])
})

it('finds no handoff in a fork without a start', () => {
  const sideChat = [row(20, 9, 'pi.user', 'user'), row(21, 9, 'pi.assistant', 'assistant')]
  expect(handoffOf([...inherited, ...sideChat], 9 as never)).toBeUndefined()
})

it('reads a thread start: its start note, first message and the source answer it inherits', () => {
  const own = [
    row(20, 9, 'conversations.identity', 'user'),
    row(21, 9, 'threads.start', 'user'),
    row(22, 9, 'pi.user', 'user'),
    row(23, 9, 'pi.assistant', 'assistant'),
  ]
  const start = handoffOf([...inherited, ...own], 9 as never, true)
  expect([start?.reset.id, start?.brief.id, start?.answer?.id, start?.inherited?.id]).toEqual([
    21, 22, 23, 11,
  ])
  expect(handoffOf([...inherited, ...own], 9 as never)).toBeUndefined()
})
