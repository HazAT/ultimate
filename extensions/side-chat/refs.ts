/** Side chat in the browser: the action that opens one. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/** `{ source }` → `{ id }`: fork `source` at its last finished answer as a read-only side chat. */
export const OpenAction = actionRef<{ source: ConversationId }, { id: ConversationId }>(
  'side-chat',
  'open',
)
