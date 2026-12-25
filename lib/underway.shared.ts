export type Underway = 'self' | 'below' | 'background'

type Conversation = {
  id: number
  parentConversationId?: number
  ownerTaskId?: number
  busy: boolean
}

export function underwayMapOf(
  conversations: readonly Conversation[],
  {
    overview,
    queue,
    started,
    pending,
    live,
  }: {
    overview?: Readonly<Record<string, { runState?: string }>>
    queue?: readonly { conversationId: number }[]
    started?: Readonly<Record<string, readonly string[]>>
    pending?: Readonly<Record<string, Readonly<Record<string, 'test'>>>>
    live: Readonly<Record<string, unknown>>
  },
): ReadonlyMap<number, Underway> {
  const parents = new Map<number, number>()
  const states = new Map<number, Underway>()
  for (const { id, parentConversationId, ownerTaskId, busy } of conversations) {
    if (ownerTaskId !== undefined && parentConversationId !== undefined)
      parents.set(id, parentConversationId)
    if (busy) states.set(id, 'self')
  }
  for (const [id, { runState }] of Object.entries(overview ?? {})) {
    if (runState === 'working' || runState === 'queued') states.set(Number(id), 'self')
  }
  for (const { conversationId } of queue ?? []) states.set(conversationId, 'self')
  for (const [id, state] of states) {
    if (state !== 'self') continue
    for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) {
      if (states.get(parent) === 'below') break
      if (!states.has(parent)) states.set(parent, 'below')
    }
  }
  const background = (id: number) => {
    for (
      let current: number | undefined = id;
      current !== undefined;
      current = parents.get(current)
    ) {
      if (states.has(current)) break
      states.set(current, 'background')
    }
  }
  for (const [id, groups] of Object.entries(started ?? {})) {
    if (groups.length) background(Number(id))
  }
  for (const [id, work] of Object.entries(pending ?? {})) {
    if (Object.keys(work).some((task) => task in live)) background(Number(id))
  }
  return states
}

export function underwayOf(
  conversations: readonly Conversation[],
  input: Parameters<typeof underwayMapOf>[1],
) {
  const states = underwayMapOf(conversations, input)
  return (id: number) => states.get(id)
}
