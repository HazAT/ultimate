import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'

export type Handoff = {
  reset: EntryRecord
  brief: EntryRecord
  system?: EntryRecord
  answer?: EntryRecord
}

const inputOf = (entry: EntryRecord) =>
  entry.kind !== 'conversations.identity' && entry.model?.[0]?.role === 'user'

export function handoffOf(
  entries: readonly EntryRecord[],
  id: ConversationId | undefined,
): Handoff | undefined {
  const own = entries.filter((entry) => entry.conversationId === id).toSorted((a, b) => a.id - b.id)
  const [reset] = own
  const brief = own.find(inputOf)
  if (reset?.kind !== 'pi.reset' || brief?.kind !== 'board.message') return undefined
  return {
    reset,
    brief,
    system: own.find((entry) => entry.kind === 'pi.system'),
    answer: own.find((entry) => entry.kind === 'pi.assistant'),
  }
}
