import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { hiddenConversationIds } from '../../visible.web.ts'

const conversations = [
  { id: 1 },
  { id: 2, branchOf: { conversationId: 1 as ConversationId } },
  { id: 3, branchOf: { conversationId: 2 as ConversationId } },
  { id: 4, parentConversationId: 3 as ConversationId },
  { id: 5, branchOf: { conversationId: 1 as ConversationId } },
  { id: 6 },
]

it('concludes a branch and its nested branches and owned children, not siblings or earlier conversations', () => {
  expect(
    [...hiddenConversationIds(conversations.toReversed(), [2])].toSorted((a, b) => a - b),
  ).toEqual([2, 3, 4])
  expect([...hiddenConversationIds(conversations, [1])].toSorted((a, b) => a - b)).toEqual([
    1, 2, 3, 4, 5,
  ])
})

it('keeps separately concluded descendants hidden when an ancestor resumes', () => {
  expect([...hiddenConversationIds(conversations, [3, 6])].toSorted((a, b) => a - b)).toEqual([
    3, 4, 6,
  ])
  expect([...hiddenConversationIds(conversations, [])]).toEqual([])
})

it('keeps a closed thread’s branches visible while hiding its own subagents and a concluded branch’s tree', () => {
  const withThreads = [
    { id: 1, label: 'agent' },
    { id: 2, label: 'thread', branchOf: { conversationId: 1 as ConversationId } },
    { id: 3, label: 'coordinator', branchOf: { conversationId: 2 as ConversationId } },
    { id: 4, parentConversationId: 2 as ConversationId },
    { id: 5, label: 'coordinator', branchOf: { conversationId: 3 as ConversationId } },
    { id: 6, label: 'thread', branchOf: { conversationId: 3 as ConversationId } },
    { id: 7, label: 'coordinator', branchOf: { conversationId: 6 as ConversationId } },
  ]
  expect([...hiddenConversationIds(withThreads, [2])].toSorted((a, b) => a - b)).toEqual([2, 4])
  expect([...hiddenConversationIds(withThreads, [3])].toSorted((a, b) => a - b)).toEqual([
    3, 5, 6, 7,
  ])
})
