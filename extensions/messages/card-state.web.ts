import type { ConversationId } from '@earendil-works/pi-durable'
import type { Message as Stored, Question } from './refs.ts'
import { answerable, openQuestion } from '../../lib/message-state.shared.ts'
import { cardKey, choices } from '../../lib/question-cards.shared.ts'
import type { CardState, Draft } from '../../lib/question-cards.shared.ts'

export {
  cardKey,
  cardOf,
  CARDS_KEY,
  choices,
  EMPTY_CARD,
  keyOf,
  position,
} from '../../lib/question-cards.shared.ts'
export type { CardState, Choice, Draft } from '../../lib/question-cards.shared.ts'

type Message = Pick<Stored, 'id' | 'reply' | 'state' | 'questions' | 'closed'> & {
  from: number | 'user' | 'remote'
  to: number | 'user' | 'remote'
}

export function newestAsked(messages: readonly Message[]) {
  return messages.findLast((message) => openQuestion(message) && !!message.questions?.length)?.id
}

export const keyCard = (conversation: ConversationId | undefined, messages: readonly Message[]) => {
  const id = newestAsked(messages.filter((message) => message.from === conversation))
  return id === undefined ? undefined : cardKey(id)
}

export const sourceCardKey = (source: string, message: number) => `${source}/${cardKey(message)}`
const fromSource = (card: string) => card.includes('/')

export function forgetSettled(cards: Record<string, CardState>, messages: readonly Message[]) {
  const open = new Set(
    messages.flatMap((message) => (answerable(message, true) ? [cardKey(message.id)] : [])),
  )
  const kept = Object.entries(cards).filter(([card]) => fromSource(card) || open.has(card))
  const keepStoreIdentityWhenNothingSettled = kept.length === Object.keys(cards).length
  return keepStoreIdentityWhenNothingSettled ? cards : Object.fromEntries(kept)
}

export function choiceForKey(question: Question, key: string) {
  const list = choices(question)
  if (/^[1-9]$/.test(key)) return Number(key) - 1 < list.length ? Number(key) - 1 : undefined
  const index = list.findIndex((choice) => choice.key === key)
  if (index >= 0) return index
  return key === 'o' ? list.findIndex((choice) => choice.custom) : undefined
}

function labelsIncludingTypedMultiAnswer(question: Question, draft: Draft) {
  const list = choices(question)
  const typed = draft.text?.trim() ?? ''
  const labels = draft.chosen.flatMap((i) => (list[i] && !list[i].custom ? [list[i].label] : []))
  return question.kind === 'multi' && draft.other && typed ? [...labels, typed] : labels
}

export function answerOf(question: Question, draft: Draft | undefined) {
  if (!draft) return ''
  if (question.kind === 'text' || (question.kind !== 'multi' && draft.other))
    return draft.text?.trim() ?? ''
  const labels = labelsIncludingTypedMultiAnswer(question, draft)
  return question.kind === 'multi' ? labels.join(', ') : (labels[0] ?? '')
}

export const answered = (questions: Question[], drafts: Record<number, Draft | undefined>) =>
  questions.flatMap((question, index) => {
    const draft = drafts[index]
    const answer =
      question.kind === 'multi' && draft
        ? labelsIncludingTypedMultiAnswer(question, draft)
        : answerOf(question, draft)
    return answer.length ? [{ question: question.text, answer }] : []
  })
