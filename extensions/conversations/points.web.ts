import type { ConversationId } from '@earendil-works/pi-durable'
import { definePoint } from '../../web/src/sdk/types.ts'

export const ConversationPhase = definePoint<
  ConversationId | undefined,
  { word: string; waiting: boolean } | undefined
>('conversations.phase')

export const Unsummarized = definePoint<ConversationId, boolean>('conversations.unsummarized')
