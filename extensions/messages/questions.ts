import { arr, bool, int, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { formatAgo } from '../../lib/format.shared.ts'
import { openQuestions, openSlots, position } from '../../lib/question-cards.shared.ts'
import { openQuestion, replacedBy } from '../../lib/message-state.shared.ts'
import { Messages } from './api.ts'
import { Standing } from '../subagents/api.ts'
import type { Message } from './api.ts'
import type { Question } from './refs.ts'

const optionSchema = obj({
  label: str({
    minLength: 1,
    description: 'A few words; the reasoning goes in detail.',
  }),
  key: opt(str({ pattern: '^[a-z]$', description: 'Its letter, "a".' })),
  detail: opt(str()),
  recommended: opt(bool({ description: 'Your pick.' })),
  preview: opt(str({ description: 'Markdown shown beside the option.' })),
})

export const questionsParameter = arr(
  obj({
    text: str({ minLength: 1 }),
    kind: strEnum(['choice', 'multi', 'confirm', 'text', 'scale']),
    ref: opt(str({ pattern: '^\\d+$', description: 'Its number, "2".' })),
    options: opt(arr(optionSchema)),
    scale: opt(
      obj({
        min: int(),
        max: int(),
        low: opt(str()),
        high: opt(str()),
      }),
    ),
    placeholder: opt(str()),
  }),
  {
    description:
      'The decisions you ask, shown as the answer card: choice (one option), multi (any), confirm (yes/no), text (typed), scale (min–max with end labels). The card adds "Something else…" and a note field itself.',
  },
)

export function checkQuestions(questions: Question[]): Question[] {
  if (!questions.length) throw new Error('questions must name at least one question')
  const refs = new Set<string>()
  const texts = new Set<string>()
  return questions.map((question, index) => {
    const where = `question ${question.ref ?? index + 1}`
    const text = question.text.trim()
    if (!text) throw new Error(`${where} has no text`)
    if (texts.has(text)) throw new Error(`${where} repeats another question's text`)
    texts.add(text)
    if (question.ref !== undefined) {
      if (refs.has(question.ref)) throw new Error(`${where} repeats another question's ref`)
      refs.add(question.ref)
    }
    const kept: Question = {
      text,
      kind: question.kind,
      ...(question.ref ? { ref: question.ref } : {}),
    }
    if (question.kind === 'choice' || question.kind === 'multi') {
      const options = (question.options ?? []).map(
        ({ label, key, detail, recommended, preview }) => ({
          label: label.trim(),
          ...(key ? { key } : {}),
          ...(detail?.trim() ? { detail: detail.trim() } : {}),
          ...(recommended ? { recommended: true } : {}),
          ...(preview?.trim() ? { preview } : {}),
        }),
      )
      if (options.length < 2) throw new Error(`${where} needs at least two options`)
      if (options.some((o) => !o.label)) throw new Error(`${where} has an option without a label`)
      if (new Set(options.map((o) => o.label)).size !== options.length)
        throw new Error(`${where} repeats an option label`)
      const keys = options.flatMap((o) => (o.key ? [o.key] : []))
      if (new Set(keys).size !== keys.length) throw new Error(`${where} repeats an option key`)
      if (options.some((o) => /^(something else|other)[.…]*$/i.test(o.label)))
        throw new Error(`${where}: the card offers "Something else…" itself; leave that option out`)
      kept.options = options
    } else if (question.kind === 'scale') {
      const scale = question.scale
      if (!scale) throw new Error(`${where} needs scale { min, max }`)
      if (scale.max <= scale.min || scale.max - scale.min > 9)
        throw new Error(`${where}: a scale runs upward over at most 10 steps`)
      kept.scale = {
        min: scale.min,
        max: scale.max,
        ...(scale.low?.trim() ? { low: scale.low.trim() } : {}),
        ...(scale.high?.trim() ? { high: scale.high.trim() } : {}),
      }
    } else if (question.kind === 'text' && question.placeholder?.trim()) {
      kept.placeholder = question.placeholder.trim()
    }
    return kept
  })
}

export { openQuestion }

export const numberList = (questions: readonly Question[]) =>
  questions.map((q, i) => `${position(q, i)}. ${q.text}`).join('; ')

export function stillOpen(message: Message, refs: readonly string[]) {
  const questions = message.questions ?? []
  if (!questions.length)
    throw new Error(
      `Message ${message.id} has no questions to name: settle it with text alone, without questions`,
    )
  if (!refs.length || new Set(refs).size !== refs.length)
    throw new Error(
      'questions names each settled question once by its card number, ["1"]; leave it out to settle the whole card',
    )
  const replacement = replacedBy(message)
  if (replacement !== undefined)
    throw new Error(
      `Message ${message.id} was replaced by message ${replacement}, which asks what still needs the user: settle that one`,
    )
  const numbered = openSlots(message).map((i) => ({
    ...questions[i],
    ref: position(questions[i], i),
  }))
  for (const ref of refs) {
    if (message.settled?.includes(ref))
      throw new Error(
        `Question ${ref} of message ${message.id} is already settled; still open: ${numberList(numbered)}`,
      )
    if (numbered.filter((q) => q.ref === ref).length !== 1)
      throw new Error(
        `Message ${message.id} has no single open question ${ref}; name one of: ${numberList(numbered)}`,
      )
  }
  return numbered.filter((q) => !refs.includes(q.ref))
}

export const gist = (message: Pick<Message, 'text' | 'questions' | 'settled'>) => {
  const open = openQuestions(message)
  const lines = open.length
    ? [`questions ${numberList(open)}`]
    : message.text
        .split('\n')
        .map((line) => line.replace(/\*\*/g, '').trim())
        .filter(Boolean)
  const line = lines.find((candidate) => candidate.includes('?')) ?? lines[0] ?? ''
  return line.length > 100 ? `${line.slice(0, 99)}…` : line
}

export async function openQuestionsNote(tx: Tx, conversationId: ConversationId, now: number) {
  const standing = await tx.doc(Standing, ROOT_CONVERSATION_ID)
  const canSettleEveryOpenQuestion = standing.ultimate === conversationId
  const keepsOneCard = !Object.values(standing).includes(conversationId)
  const open = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.filter(
    (m) => openQuestion(m) && (canSettleEveryOpenQuestion || m.from === conversationId),
  )
  if (!open.length) return undefined
  const asker = (m: Message) => (m.from === conversationId ? '' : ` from #${m.from}`)
  const text = `Open questions to the user, unanswered until they answer or dismiss them:\n${open
    .map(
      (m) =>
        `- message ${m.id}${asker(m)}: ${gist(m)} (asked ${formatAgo(m.at, now, { ago: true })})`,
    )
    .join(
      '\n',
    )}${canSettleEveryOpenQuestion ? `\nWhen the user decides one in your chat, settle it with tools.action({extension: 'messages', action: 'settle', args: { messageId, text }}); when they decided only some of its questions, add questions: ['2'] with those card numbers, and the rest stay open on the card.` : ''}${keepsOneCard ? '\nA new ask replaces it: put in what still needs their decision.' : ''}`
  const perInputCacheReminder = {
    kind: 'board.open',
    data: { ids: open.map((m) => m.id) },
    model: [{ role: 'user' as const, content: text, timestamp: now }],
  }
  return { entries: [perInputCacheReminder] }
}
