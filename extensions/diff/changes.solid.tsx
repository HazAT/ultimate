import type { ConversationId } from '@earendil-works/pi-durable'
import { createMemo } from 'solid-js'
import {
  ROOT,
  keepLast,
  useAction,
  useConversation,
  useEvents,
  useExtensionUiState,
} from '@/sdk/solid'
import { Committed } from '../coding-tools/ui.solid.tsx'
import { SubmissionLanded } from '../workspaces/ui.solid.tsx'
import { BranchDiffAction } from './refs.ts'

const writers = new Set(['edit', 'write', 'bash'])

export function useBranchDiffReadAgainOnWorktreeChanges(id: () => ConversationId) {
  const conversation = useConversation()
  const events = useEvents({ events: [Committed, SubmissionLanded], limit: 20 })
  const moved = createMemo(() => {
    const own = (events() ?? []).find(
      ({ data }) => ('conversation' in data ? data.conversation : data.conversationId) === id(),
    )
    const shown = conversation()
    const lastWrite = shown.entries.findLast((entry) => {
      const message = entry.model?.[0]
      return message?.role === 'toolResult' && writers.has(message.toolName)
    })
    return [own?.id, lastWrite?.id, shown.busy]
  })
  return useAction(BranchDiffAction, () => ({ conversation: id() }), {
    conversation: ROOT,
    onError: keepLast,
    on: moved,
  })
}

export const useFileToReveal = () =>
  useExtensionUiState<{ conversation: number; path: string } | null>('focus', null)
