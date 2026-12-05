/** To @ultimate: the action that sends a message typed elsewhere to @ultimate, and its two entries. Browser-safe. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { actionRef } from '../../shared/extension-api.ts'

/** The user's words as @ultimate's `to-ultimate.input` entry: what they typed and the conversation they typed it in. */
export type ToUltimateInput = { from: ConversationId; text: string }

/** The display-only `to-ultimate.sent` line in the conversation the user typed in. */
export type ToUltimateSent = { to: ConversationId; text: string; images?: number }

/**
 * Send `text` (and up to four pasted `images`), typed in the calling conversation, to @ultimate as the user's own
 * input; `key` makes a repeated call send once. Refused from @ultimate's own conversation. Returns @ultimate's id.
 */
export const SendAction = actionRef<
  { key: string; text: string; images?: { data: string; mimeType: string }[] },
  { conversation: ConversationId }
>('to-ultimate', 'send')
