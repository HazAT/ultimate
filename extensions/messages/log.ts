import type { Tx } from '@earendil-works/pi-durable'
import { defineDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { answerable, isOpen } from '../../lib/message-state.shared.ts'
import { Messages } from './api.ts'
import type { Message } from './api.ts'

export async function append(tx: Tx, input: Omit<Message, 'id' | 'at'>) {
  const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)

  const message = {
    ...input,
    id: log.next++,
    at: Date.now(),
  }
  log.messages.push(message)
  trim(log.messages)
  return message
}

export function trim(messages: Message[], cap = 300) {
  const extra = messages.length - cap
  if (extra <= 0) return
  const latestReply = new Map(
    messages.flatMap((m) => (m.from === 'user' && m.re !== undefined ? [[m.re, m.id]] : [])),
  )
  const lastTouched = (m: Message) => latestReply.get(m.id) ?? m.id
  const dropped = new Set(
    messages
      .filter((m) => !isOpen(m) && !answerable(m))
      .toSorted((a, b) => lastTouched(a) - lastTouched(b) || a.id - b.id)
      .slice(0, extra)
      .map((m) => m.id),
  )
  for (let i = messages.length - 1; i >= 0; i--)
    if (dropped.has(messages[i].id)) messages.splice(i, 1)
}
export const terminal = {
  status: 'terminal',
  outcome: { status: 'completed', result: null },
} as const

export const ConversationRequestReceipts = defineDoc<{ ids: Record<string, number> }>({
  kind: 'board.requests',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ ids: {} }),
})
