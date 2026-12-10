import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'

export type Handoff = {
  reset: EntryRecord
  brief: EntryRecord
  system?: EntryRecord
  answer?: EntryRecord
  inherited?: EntryRecord
}

const inputOf = (entry: EntryRecord) =>
  entry.kind !== 'conversations.identity' && entry.model?.[0]?.role === 'user'

const known = new WeakMap<readonly EntryRecord[], Map<string, Handoff | undefined>>()

export function handoffOf(
  entries: readonly EntryRecord[],
  id: ConversationId | undefined,
  thread = false,
): Handoff | undefined {
  const byConversation = known.get(entries) ?? new Map()
  known.set(entries, byConversation)
  const key = `${id}:${thread}`
  if (!byConversation.has(key))
    byConversation.set(key, thread ? threadStart(entries, id) : find(entries, id))
  return byConversation.get(key)
}

const ownOf = (entries: readonly EntryRecord[], id: ConversationId | undefined) =>
  entries.filter((entry) => entry.conversationId === id).toSorted((a, b) => a.id - b.id)

function find(entries: readonly EntryRecord[], id: ConversationId | undefined) {
  const own = ownOf(entries, id)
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

function threadStart(entries: readonly EntryRecord[], id: ConversationId | undefined) {
  const own = ownOf(entries, id)
  const reset = own.find((entry) => entry.kind === 'threads.start')
  const brief = own.find((entry) => entry.kind === 'pi.user')
  if (!reset || !brief) return undefined
  return {
    reset,
    brief,
    system: own.find((entry) => entry.kind === 'pi.system') ?? latest(entries, id, 'pi.system'),
    answer: own.find((entry) => entry.kind === 'pi.assistant'),
    inherited: latest(entries, id, 'pi.assistant'),
  }
}

const latest = (entries: readonly EntryRecord[], id: ConversationId | undefined, kind: string) =>
  entries
    .filter((entry) => entry.conversationId !== id && entry.kind === kind)
    .toSorted((a, b) => b.id - a.id)[0]
