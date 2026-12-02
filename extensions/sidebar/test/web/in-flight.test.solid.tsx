import { expect, it } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import type { WorkspaceIndex } from '../../../workspaces/types.ts'
import { inFlight } from '../../root.solid.tsx'
import type { SidebarConversation } from '../../state.solid.tsx'

it('keeps a branch in flight after it landed while an owned subagent still works', () => {
  const id = parseConversationId(12)
  const branch = { id, busy: false, inputAt: 1 } as SidebarConversation
  const index = {
    items: {},
    queue: [],
    landers: {},
    landerConversations: {},
    results: {
      a: { conversationId: id, outcome: 'landed', at: 2, steps: [{ step: 'push', at: 5 }] },
    },
  } as unknown as WorkspaceIndex
  expect(inFlight(branch, index, false, [])).toBe(false)
  expect(inFlight(branch, index, true, [])).toBe(true)
})
