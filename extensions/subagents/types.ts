import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import type { ExpiresWithRun } from '../entries/refs.ts'
export type AgentOrigin = ExpiresWithRun & {
  body: string
  agent: string
  failed?: boolean
  sender: ConversationId
  entry?: EntryId
  kind: 'instruction' | 'report'
}
