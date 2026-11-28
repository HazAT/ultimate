import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'

import { ASK } from './ask.shared.ts'

const ROUND_PAGE = 64

export async function answerText(tx: Tx, conversationId: ConversationId, answer: EntryId) {
  const message = (await tx.entry(answer))?.model?.[0]
  if (message?.role !== 'assistant') return ''
  const asks = message.content.flatMap((part) =>
    part.type === 'toolCall' && part.name === ASK ? [part] : [],
  )
  if (!asks.length)
    return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
  const round = await tx.scanEntries(
    { conversationId, minEntryId: (answer + 1) as EntryId },
    ROUND_PAGE,
  )
  for (const entry of round.items) {
    const result = entry.model?.[0]
    if (result?.role !== 'toolResult') break
    if (result.toolName !== ASK || result.isError) continue
    const text = (asks.find((call) => call.id === result.toolCallId)?.arguments ?? {}).text
    return typeof text === 'string' ? text : ''
  }
  return ''
}
