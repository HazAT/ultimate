import type { EntryRecord, EntryId, ConversationId } from '@earendil-works/pi-durable'
import { describe, expect, it, vi } from 'vitest'
import {
  answerTo,
  answeredMessages,
  conversationState,
  conversationWait,
  waitLabel,
  stateWord,
  messageStatus,
  offscreen,
  openMessages,
  outgoingState,
  reportOf,
  scriptMessaged,
  sentBy,
  sentStatus,
  waitingOnUser,
  isOpen,
} from '../../data.web.ts'
import type { Message } from '../../refs.ts'
import { questionsOf } from '../../waiting.web.ts'

vi.mock('../../../lineage/ui.tsx', async () => import('../../../lineage/refs.ts'))
vi.mock('../../../workspaces/ui.tsx', async () => import('../../../workspaces/refs.ts'))
vi.mock('../../../subagents/ui.tsx', async () => import('../../../subagents/refs.ts'))

const response = (id: number, calls: string[]) =>
  ({
    id,
    conversationId: 7,
    kind: 'pi.assistant',
    model: [
      {
        role: 'assistant',
        content: calls.map((call) => ({ type: 'toolCall', id: call, name: 'message' })),
      },
    ],
  }) as unknown as EntryRecord

describe('offscreen', () => {
  it('points each way at the nearest question out of view, counting those that way, never at those in view', () => {
    expect(
      offscreen([
        { key: 1, place: 'above' },
        { key: 2, place: 'above' },
        { key: 3, place: 'visible' },
        { key: 4, place: 'below' },
        { key: 5, place: 'below' },
      ]),
    ).toEqual({ up: { count: 2, nearest: 2 }, down: { count: 2, nearest: 4 } })
    expect(offscreen([{ key: 1, place: 'visible' }])).toEqual({ up: undefined, down: undefined })
  })
})

it('keeps inherited branch questions out of a side chat, but still tracks its own questions', () => {
  const branchQuestion: Message = {
    id: 1,
    from: 4 as ConversationId,
    to: 'user',
    text: 'Approve?',
    at: 0,
    reply: true,
    state: 'delivered',
  }
  const pointer = {
    id: 10,
    conversationId: 2,
    kind: 'board.asked',
    data: { message: branchQuestion.id },
  } as unknown as EntryRecord
  expect(questionsOf(2, [branchQuestion], [pointer]).map((q) => q.key)).toEqual(['p10'])
  expect(questionsOf(7, [branchQuestion], [pointer])).toEqual([])

  const ownQuestion = { ...branchQuestion, id: 2, from: 7 as ConversationId, call: 'ask/message' }
  const ownResponse = response(11, ['ask'])
  expect(
    questionsOf(7, [branchQuestion, ownQuestion], [pointer, ownResponse]).map((q) => ({
      key: q.key,
      entry: q.entry,
      card: q.card,
    })),
  ).toEqual([{ key: 'm2', entry: 11, card: '[data-message-outgoing="2"]' }])
})

describe('messages answer labels', () => {
  const request = {
    id: 1,
    from: 'user' as const,
    to: 2 as ConversationId,
    text: 'Question',
    at: 0,
    reply: true,
    state: 'answered' as const,
    answer: 10 as EntryId,
  }
  it('includes one-way deliveries without requiring the answered state', () => {
    const oneWay = {
      ...request,
      from: 4 as ConversationId,
      reply: false,
      state: 'delivered' as const,
    }
    expect(answeredMessages([oneWay], 2 as ConversationId, 10)).toEqual([oneWay])
  })
  it('ignores other answers, conversations and requests with no answer', () => {
    expect(
      answeredMessages(
        [
          { ...request, answer: 11 as EntryId },
          { ...request, to: 3 as ConversationId },
          { ...request, answer: undefined },
        ],
        2 as ConversationId,
        10,
      ),
    ).toEqual([])
  })
  it('keeps every matching request in log order, excluding outgoing replies', () => {
    const second = { ...request, id: 2, from: 4 as ConversationId, reply: false }
    expect(
      answeredMessages(
        [request, second, { ...request, id: 3, to: 'user' }],
        2 as ConversationId,
        10,
      ),
    ).toEqual([request, second])
  })
})

describe('compact messages', () => {
  const base = { text: '', at: 0, reply: true, state: 'delivered' as const }
  // #2 is @ultimate, #4 a branch it started.
  const messages: Message[] = [
    { ...base, id: 1, from: 2 as ConversationId, to: 'user' }, // @ultimate asks the user
    { ...base, id: 2, from: 'user', to: 2 as ConversationId }, // the user asks @ultimate
    { ...base, id: 3, from: 2 as ConversationId, to: 4 as ConversationId }, // @ultimate asks the branch
    { ...base, id: 4, from: 2 as ConversationId, to: 4 as ConversationId, state: 'answered' },
    { ...base, id: 5, from: 4 as ConversationId, to: 2 as ConversationId, reply: false, re: 4 }, // the branch's answer
    { ...base, id: 6, from: 2 as ConversationId, to: 'user', reply: false }, // one-way update
    { ...base, id: 7, from: 'user', to: 4 as ConversationId, state: 'sent' },
    { ...base, id: 8, from: 2 as ConversationId, to: 4 as ConversationId, state: 'failed' },
  ]
  it('says who waits: open questions to the user apart from other open requests', () => {
    expect(messages.map(messageStatus)).toEqual([
      'yours',
      'waiting',
      'waiting',
      'answered',
      'reply',
      'one-way',
      'waiting',
      'failed',
    ])
    expect(messageStatus({ ...messages[5], state: 'sent' })).toBe('sending')
  })
  it('counts only open reply-enabled questions to the user', () => {
    // #1 is open; the one-way update, the answered and sending ones and those to others do not wait on the user.
    expect(
      waitingOnUser({
        messages: [
          ...messages,
          { ...base, id: 9, from: 2 as ConversationId, to: 'user', state: 'answered' },
          { ...base, id: 10, from: 2 as ConversationId, to: 'user', state: 'sent' },
          { ...base, id: 11, from: 2 as ConversationId, to: 'user', state: 'dismissed' },
        ],
        next: 12,
      }),
    ).toBe(1)
    expect(waitingOnUser({ messages: [], next: 1 })).toBe(0)
  })
})

it('pairs a question with your answer', () => {
  const question: Message = {
    id: 2,
    from: 7 as ConversationId,
    to: 'user',
    reply: true,
    text: 'Ship it?',
    at: 100,
    state: 'answered',
  }
  const answer: Message = {
    ...question,
    id: 3,
    from: 'user',
    to: question.from,
    reply: false,
    re: 2,
  }
  const log = [question, answer]
  expect(answerTo(log, question)).toBe(answer)
  expect(answerTo(log, answer)).toBeUndefined()
})

const script = (id: string) => ({ id, name: 'codemode' })
describe('messages a codemode script sent', () => {
  const base = {
    from: 2 as ConversationId,
    to: 'user' as const,
    text: 'Ship it?',
    at: 100,
    reply: true,
  }
  // Identical texts from two scripts and a direct call, in different states, plus a message to a branch and one from
  // before the log recorded calls.
  const log: Message[] = [
    { ...base, id: 1, state: 'answered', call: 'a/c1' },
    { ...base, id: 2, state: 'delivered', call: 'b/c1' },
    { ...base, id: 3, state: 'delivered', call: 'a/c3', reply: false },
    { ...base, id: 4, state: 'delivered', call: 'a' },
    { ...base, id: 5, state: 'sent', to: 4 as ConversationId, call: 'a/c4' },
    { ...base, id: 6, state: 'delivered', call: 'ab/c1' },
    { ...base, id: 7, state: 'delivered' },
  ]
  it('binds each identical text to the call that sent it, in the order sent', () => {
    expect(sentBy(log, 'a').map((m) => [m.id, messageStatus(m)])).toEqual([
      [1, 'answered'],
      [3, 'one-way'],
      [4, 'yours'],
    ])
    expect(sentBy(log, 'b').map((m) => [m.id, messageStatus(m)])).toEqual([[2, 'yours']])
    expect(sentBy(log, 'c')).toEqual([])
  })
  it('keeps a script visible from the log alone, with or without a result', () => {
    expect(scriptMessaged(script('b'), { messages: log, next: 8 })).toBe(true)
    expect(scriptMessaged(script('c'), { messages: log, next: 8 })).toBe(false)
    expect(scriptMessaged({ id: 'b', name: 'bash' }, { messages: log, next: 8 })).toBe(false)
    expect(scriptMessaged(script('b'), undefined)).toBe(false)
  })
})

describe('a sent message the log no longer holds', () => {
  const message: Message = {
    id: 1,
    from: 2 as ConversationId,
    to: 'user',
    text: 'Ship it?',
    at: 0,
    reply: true,
    state: 'delivered',
  }
  it('reads as sending only while its call runs, then shows no state', () => {
    expect(sentStatus(undefined, true)).toBe('sending')
    expect(sentStatus(undefined, false)).toBeUndefined()
    expect(sentStatus(message, false)).toBe('yours')
    expect(outgoingState(undefined, true, true)).toBe('sending')
    expect(outgoingState(undefined, true, false)).toBeUndefined()
    expect(outgoingState(message, true, false)).toBe('awaiting your reply')
    expect(outgoingState({ ...message, reply: false }, true, false)).toBe('delivered')
  })
})

/** A log of reply-expected questions from conversation 2 to the user, each overridable. */
const messagesLog = (...messages: Partial<Message>[]) => ({
  messages: messages.map((message, index) => ({
    id: index + 1,
    from: 2 as ConversationId,
    to: 'user' as const,
    text: 'Question',
    at: 0,
    reply: true,
    state: 'delivered' as const,
    ...message,
  })),
  next: messages.length + 1,
})

describe('conversation state', () => {
  const primary = { id: 2, kind: 'primary' as const }
  const toUser = messagesLog({ from: 2 as ConversationId, to: 'user' })

  it('is paused, not working, while a pause parks its run', () => {
    expect(conversationState({ ...primary, busy: true, parked: true }, toUser)).toBe('paused')
    expect(
      conversationState({ ...primary, runState: 'working', parked: true }, messagesLog()),
    ).toBe('paused')
  })

  it('is working while it runs or has input queued, before anything else', () => {
    expect(conversationState({ ...primary, busy: true }, messagesLog())).toBe('working')
    expect(conversationState({ ...primary, runState: 'working' }, messagesLog())).toBe('working')
    expect(conversationState({ ...primary, runState: 'queued' }, messagesLog())).toBe('working')
  })

  it('waits on the user over working while any question to the user is open for the primary agent', () => {
    // The bug: @ultimate's row and phone button said `working` and hid the questions branches had asked the user.
    const asked = messagesLog(
      { from: 5 as ConversationId, to: 'user' },
      { from: 6 as ConversationId, to: 'user' },
    )
    const state = conversationState({ ...primary, busy: true }, asked)
    expect(stateWord(state, waitingOnUser(asked))).toBe('2 waiting on you')
    // A one-way branch message does not count as a question to the user.
    expect(
      conversationState(
        { ...primary, busy: true },
        messagesLog({ from: 5 as ConversationId, to: 2 as ConversationId, reply: false }),
      ),
    ).toBe('working')
  })

  it('waits for a non-subagent question of its own, never for a subagent or an unrelated conversation', () => {
    expect(conversationState({ id: 2, kind: 'other', runState: 'answered' }, toUser)).toBe('waits')
    expect(conversationState({ id: 2, kind: 'subagent', runState: 'answered' }, toUser)).not.toBe(
      'waits',
    )
    expect(conversationState({ id: 3, kind: 'other', runState: 'answered' }, toUser)).not.toBe(
      'waits',
    )
  })

  it('waits on the user over working while a branch has its own question open', () => {
    // The bug: a branch whose worker ran showed `working` and hid the question it had asked the user.
    const branch = { id: 2, kind: 'other' as const }
    expect(conversationState({ ...branch, busy: true }, toUser)).toBe('waits')
    expect(conversationState({ ...branch, runState: 'working' }, toUser)).toBe('waits')
    expect(conversationState({ ...branch, busy: true }, messagesLog())).toBe('working')
  })

  it('shows no wait for an idle branch that reported to its starter', () => {
    const branch = { id: 5, kind: 'other' as const }
    const log = messagesLog({
      from: 5 as ConversationId,
      to: 3 as ConversationId,
      reply: false,
      report: true,
    })
    expect(conversationState(branch, log)).toBe('idle')
    expect(waitLabel(conversationWait(branch, log))).toBeUndefined()
    expect(conversationState({ ...branch, runState: 'error' }, log)).toBe('failed')
  })

  // The stale tell in another project's store (2026-11-05) kept showing as waiting once nothing could answer it.
  it('lists only user questions as waiting, never an old reply-expected tell either way, and one-way messages in delivery', () => {
    const remote = { project: 'my-app', machine: 'local', key: 'test' }
    const { messages } = messagesLog(
      { from: 'remote', to: 2 as ConversationId, remote },
      { from: 'remote', to: 2 as ConversationId, remote, state: 'sent' },
      { from: 'remote', to: 2 as ConversationId, remote, reply: false },
      { from: 5 as ConversationId, to: 2 as ConversationId, reply: false },
      { to: 'remote', remote },
      { to: 'user' },
      { to: 5 as ConversationId, state: 'sent', reply: false },
    )
    const { waiting, requests, delivering } = openMessages(messages, 2)
    expect(waiting.map((m) => m.id)).toEqual([6])
    expect(requests).toEqual([])
    expect(delivering.map((m) => m.id)).toEqual([7])
    expect(messages.filter(isOpen).map((m) => m.id)).toEqual([6])
  })

  it('awaits timers, never a one-way tell', () => {
    const told = messagesLog({
      from: 2 as ConversationId,
      to: 'remote',
      reply: false,
      remote: { project: 'ultimate-eval', machine: 'local', key: 'test' },
    })
    expect(conversationState(primary, told)).toBe('idle')
    const timers = [{ name: 'Check result', nextAt: 200, subscribers: [2] }]
    expect(conversationState(primary, messagesLog(), timers)).toBe('awaiting')
    expect(
      stateWord(
        conversationState(primary, messagesLog(), timers),
        0,
        waitLabel(conversationWait(primary, messagesLog(), timers)),
      ),
    ).toMatch(/^waits on Check result · /)
    expect(stateWord('waits', 2)).toBe('2 waiting on you')
    expect(stateWord('failed')).toBe('failed')
    expect(stateWord('done')).toBe('done')
    expect(stateWord('idle')).toBe('idle')
  })

  it('done for an answered subagent, idle for any other answered conversation', () => {
    expect(
      conversationState({ id: 5, kind: 'subagent', runState: 'answered' }, messagesLog()),
    ).toBe('done')
    expect(conversationState({ id: 5, kind: 'other', runState: 'answered' }, messagesLog())).toBe(
      'idle',
    )
  })
})

describe('reportOf', () => {
  const report: Message = {
    id: 9,
    from: 7 as ConversationId,
    to: 1 as ConversationId,
    text: 'A',
    at: 0,
    reply: false,
    state: 'delivered',
    report: true,
    routed: 30 as EntryId,
  }
  const answer = (stopReason: string, ...content: object[]) =>
    ({
      id: report.routed,
      conversationId: report.from,
      kind: 'pi.assistant',
      model: [{ role: 'assistant', stopReason, content }],
    }) as unknown as EntryRecord
  const text = (words: string) => ({ type: 'text', text: words })
  const thinking = { type: 'thinking', thinking: 'hm' }

  it('finds the report a stopped answer was routed as', () => {
    expect(reportOf([report], answer('stop', thinking, text('A')))).toBe(report)
  })

  it('leaves alone answers the card cannot show whole', () => {
    expect(reportOf([report], answer('length', text('A')))).toBeUndefined()
    expect(reportOf([report], answer('stop', text('A'), thinking, text('B')))).toBeUndefined()
  })
})
