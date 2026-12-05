import type { ConversationId } from '@earendil-works/pi-durable'
import { useUiState } from '@/sdk/solid'
import type { ReplyTarget } from './quote.web.ts'

export function useReplyTarget(conversation: () => ConversationId | undefined) {
  return useUiState<ReplyTarget | null>(() => `ext.reply.${conversation() ?? 'none'}`, null)
}
