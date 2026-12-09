import { defineEntry } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId } from '@earendil-works/pi-durable'

export const BranchedEntry = defineEntry<{
  branch: ConversationId
  at: EntryId
  intent: string
  images?: number
  from?: ConversationId
}>('lineage.branched')
