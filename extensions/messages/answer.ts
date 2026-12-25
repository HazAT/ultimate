import type { ConversationId, EntryId, Tx } from '@earendil-works/pi-durable'
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export const AskAnswers = defineDoc<{ answers: Record<number, string> }>({
  kind: 'board.ask-answers',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ answers: {} }),
})

export async function answerText(tx: Tx, conversationId: ConversationId, answer: EntryId) {
  const asked = (await tx.doc(AskAnswers, conversationId)).answers[answer]
  if (asked !== undefined) return asked
  const message = (await tx.entry(answer))?.model?.[0]
  if (message?.role !== 'assistant') return ''
  const text = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
  return text === CLAUDE_CODE_EMPTY_ANSWER ? '' : text
}

const CLAUDE_CODE_EMPTY_ANSWER = '(no content)'
