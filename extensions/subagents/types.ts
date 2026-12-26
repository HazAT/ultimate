import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
export type AgentOrigin = {
  body: string
  agent: string
  failed?: boolean
  sender: ConversationId
  entry?: EntryId
  images?: number
  kind: 'instruction' | 'report'
}

export type SubagentCallDetails = {
  conversationId: ConversationId
  background?: true
  yielded?: true
  answerId?: EntryId
  outcome?: 'answered' | 'unanswered'
}

export type SubagentWaitDetails = {
  conversationIds: ConversationId[]
  yielded?: true
}
