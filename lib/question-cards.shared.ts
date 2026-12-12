export type CardQuestion = {
  text: string
  kind: 'choice' | 'multi' | 'confirm' | 'text' | 'scale'
  ref?: string
  options?: {
    label: string
    key?: string
    detail?: string
    recommended?: boolean
    preview?: string
  }[]
  scale?: { min: number; max: number; low?: string; high?: string }
  placeholder?: string
}

export type Choice = {
  label: string
  key?: string
  detail?: string
  recommended?: boolean
  preview?: string
  custom?: true
}

export type Draft = { chosen: number[]; text?: string; other?: boolean }

export type CardState = {
  drafts: Record<number, Draft>
  note: string
  current: number
  text: string
}

export const CARDS_KEY = 'ext.questions.cards'

export const cardKey = (message: number) => `message:${message}`

export const EMPTY_CARD: CardState = { drafts: {}, note: '', current: 0, text: '' }

function pickDraft(question: CardQuestion): Draft | undefined {
  const chosen = choices(question).flatMap((choice, index) => (choice.recommended ? [index] : []))
  if (!chosen.length) return undefined
  return { chosen: question.kind === 'multi' ? chosen : chosen.slice(0, 1) }
}

export function cardOf(
  cards: Record<string, CardState> | undefined,
  card: string,
  questions: readonly CardQuestion[],
): CardState {
  const stored = cards?.[card]
  const drafts: Record<number, Draft> = {}
  for (const [index, question] of questions.entries()) {
    const draft = stored?.drafts[index] ?? pickDraft(question)
    if (draft) drafts[index] = draft
  }
  const firstWithoutPick = Math.max(
    0,
    questions.findIndex((_, index) => !drafts[index]),
  )
  return { ...EMPTY_CARD, current: firstWithoutPick, ...stored, drafts }
}

const steps = (question: CardQuestion) => {
  const { min = 1, max = 5 } = question.scale ?? {}
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => ({ label: String(min + i) }))
}

export function choices(question: CardQuestion): Choice[] {
  if (question.kind === 'text') return []
  if (question.kind === 'scale') return steps(question)
  return [
    ...(question.kind === 'confirm'
      ? [
          { label: 'Yes', key: 'y' },
          { label: 'No', key: 'n' },
        ]
      : (question.options ?? [])),
    { label: 'Something else…', custom: true },
  ]
}

export const position = (question: CardQuestion, index: number) => question.ref ?? String(index + 1)

export function keyOf(question: CardQuestion, index: number) {
  const list = choices(question)
  const choice = list[index]
  if (!choice) return undefined
  if (choice.key) return choice.key
  if (choice.custom && !list.some((c) => c.key === 'o')) return 'o'
  return index < 9 ? String(index + 1) : undefined
}
