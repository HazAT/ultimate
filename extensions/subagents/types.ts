import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import type { ForRun } from '../entries/refs.ts'
export type AgentOrigin = ForRun & {
  body: string
  agent: string
  failed?: boolean
  sender: ConversationId
  entry?: EntryId
  kind: 'instruction' | 'report'
}
