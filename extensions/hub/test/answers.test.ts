import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { unreadAnswers } from '../answers.ts'

const id = 1 as ConversationId
const asked = 10 as EntryId
const day = 86_400_000
const now = 15 * day
const root = { id, busy: false, answerAt: now - 1, label: 'agent', title: '@ultimate' }
const userInput = { id: asked, at: now - 100 }
const state = {
  seenSince: now - 150,
  live: {},
  overview: { 1: { runState: 'answered' as const, answerId: 20, userInput, activity: 'It works' } },
}

it('lists a settled answer to a typed question until it is seen', () => {
  expect(unreadAnswers([root], state, now)).toEqual([
    {
      conversation: 1,
      name: '@ultimate',
      at: now - 1,
      questionId: 10,
      answerId: 20,
      activity: 'It works',
    },
  ])
  expect(unreadAnswers([root], { ...state, seen: { 1: now } }, now)).toEqual([])
  const later = { ...root, answerAt: now + 50 }
  expect(unreadAnswers([later], { ...state, seen: { 1: root.answerAt } }, now + 100)).toEqual([])
})

it('holds a kickoff while the branch works and lists the final answer even after reading the kickoff', () => {
  const branch = {
    id: 2 as ConversationId,
    busy: false,
    branchOf: { conversationId: id, at: 11 as EntryId },
  }
  const kickoff = { ...root, answerAt: now - 80 }
  const finished = { ...branch, answerAt: now - 40 }
  const sawKickoff = { ...state, seen: { 1: kickoff.answerAt } }
  expect(unreadAnswers([kickoff, { ...branch, busy: true }], state, now)).toEqual([])
  expect(
    unreadAnswers(
      [root, branch],
      { ...state, pending: { 2: { '90': 'test' } }, live: { 90: {} } },
      now,
    ),
  ).toEqual([])
  expect(unreadAnswers([kickoff, finished], state, now)).toEqual([])
  expect(unreadAnswers([root, finished], sawKickoff, now)).toMatchObject([
    { conversation: 1, at: root.answerAt },
  ])
})

it('ignores subagents, concluded conversations and instances without seen tracking or user input', () => {
  expect(
    unreadAnswers([{ ...root, parentConversationId: 2 as ConversationId }], state, now),
  ).toEqual([])
  expect(unreadAnswers([root], { ...state, concluded: [id] }, now)).toEqual([])
  expect(unreadAnswers([root], { ...state, seenSince: null }, now)).toEqual([])
  expect(unreadAnswers([root], { ...state, seenSince: undefined }, now)).toEqual([])
  expect(
    unreadAnswers(
      [root],
      { ...state, overview: { 1: { ...state.overview[1], userInput: undefined } } },
      now,
    ),
  ).toEqual([])
})

it('quietens old answers after three days and shelves them after fourteen', () => {
  expect(unreadAnswers([root], state, root.answerAt + 3 * day)[0]).not.toHaveProperty('quiet')
  expect(unreadAnswers([root], state, root.answerAt + 3 * day + 1)[0].quiet).toBe(true)
  expect(unreadAnswers([root], state, root.answerAt + 14 * day)).toHaveLength(1)
  expect(unreadAnswers([root], state, root.answerAt + 14 * day + 1)).toEqual([])
})
