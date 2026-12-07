import type { Question } from '../messages/refs.ts'
import { choices } from '../../lib/question-cards.shared.ts'
import type { CardState, Choice, Draft } from '../../lib/question-cards.shared.ts'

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

export function selectChoice(
  old: CardState,
  index: number,
  option: number,
  choice: Choice,
  multi: boolean,
  pressed?: boolean,
): CardState {
  const previous = old.drafts[index] ?? { chosen: [] }
  const on = pressed ?? !(choice.custom ? previous.other : previous.chosen.includes(option))
  const next = multi
    ? choice.custom
      ? { ...previous, other: on }
      : {
          ...previous,
          chosen: on
            ? [...new Set([...previous.chosen, option])].toSorted((a, b) => a - b)
            : previous.chosen.filter((i) => i !== option),
        }
    : { ...previous, chosen: choice.custom ? [] : [option], other: !!choice.custom }
  return { ...old, current: index, drafts: { ...old.drafts, [index]: next } }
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
