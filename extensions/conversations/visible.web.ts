import type { ConversationId } from '@earendil-works/pi-durable'
export function hiddenConversationIds(
  conversations: readonly {
    id: number
    label?: string
    parentConversationId?: ConversationId
    branchOf?: { conversationId: ConversationId }
  }[],
  concluded: readonly number[],
) {
  const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]))
  const branchParent = (id: ConversationId) => {
    const seen = new Set<number>()
    let at: ConversationId | undefined = id
    while (at !== undefined && byId.get(at)?.label === 'thread') {
      if (seen.has(at)) return undefined
      seen.add(at)
      at = byId.get(at)?.branchOf?.conversationId
    }
    return at
  }
  const hidden = new Set(concluded)
  let changed = true
  while (changed) {
    changed = false
    for (const conversation of conversations) {
      if (hidden.has(conversation.id)) continue
      const parent =
        conversation.parentConversationId ??
        (conversation.branchOf ? branchParent(conversation.branchOf.conversationId) : undefined)
      if (parent !== undefined && hidden.has(parent)) {
        hidden.add(conversation.id)
        changed = true
      }
    }
  }
  return hidden
}
