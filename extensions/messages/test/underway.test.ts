import { expect, it } from 'vitest'
import { underwayOf } from '../../../lib/underway.shared.ts'

it('rolls up foreground and background work through every owned ancestor', () => {
  const tree = [
    { id: 1, busy: false },
    { id: 2, parentConversationId: 1, ownerTaskId: 12, busy: false },
    { id: 3, parentConversationId: 2, ownerTaskId: 13, busy: true },
  ]
  const working = underwayOf(tree, {
    started: { 1: ['bash'] },
    pending: { 2: { 'test:4': 'test' } },
  })
  expect([1, 2, 3].map(working)).toEqual(['below', 'below', 'self'])

  const idleTree = tree.map((node) => ({ ...node, busy: false }))
  const background = underwayOf(idleTree, { pending: { 3: { 'agy:5': 'agy' } } })
  expect([1, 2, 3].map(background)).toEqual(['background', 'background', 'background'])
})
