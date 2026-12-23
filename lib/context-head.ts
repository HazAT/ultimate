import { InboxDoc } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'

export const queuedHeadWrites = async (tx: Tx, id: ConversationId) =>
  (await tx.doc(InboxDoc, id)).items.flatMap((item) =>
    item.mode === 'write' && item.entry.head !== undefined
      ? [{ id: item.id, head: item.entry.head }]
      : [],
  )
