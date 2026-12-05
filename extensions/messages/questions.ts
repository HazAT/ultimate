import { arr, bool, int, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { formatAgo } from '../../lib/format.shared.ts'
import { openQuestion } from '../../lib/message-state.shared.ts'
import { position } from '../../lib/question-cards.shared.ts'
import { Messages } from './api.ts'
import { Standing } from '../subagents/api.ts'
import type { Message } from './api.ts'
import type { Decision, Question, Stake } from './refs.ts'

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

const REASON_CHARS = 100

const stakeSchema = (what: string) =>
  obj(
    {
      level: strEnum(['low', 'med', 'high']),
      reason: str({ minLength: 1, description: `Why, at most ${REASON_CHARS} characters.` }),
    },
    { description: what },
  )

export const decisionParameter = obj(
  {
    ask: str({ minLength: 1, description: 'The decision, in one sentence.' }),
    evidence: stakeSchema(
      'How well your pick is proven: high when a recorded run proves it, med for tests or reads only, low for judgement.',
    ),
    reach: opt(stakeSchema('Who sees or is touched by it, when you know.')),
    undo: opt(stakeSchema('How hard it is to take back, when you know.')),
    question: opt(
      str({
        description:
          'The number on the card of the question it decides; default the first choice or yes/no question.',
      }),
    ),
    pick: opt(strEnum(['yes', 'no'], { description: 'Your pick, for a yes/no question.' })),
  },
  {
    description:
      "What the card decides. Your pick is the decided question's recommended option (exactly one), or pick for a yes/no question.",
  },
)

function checkStake(name: string, stake: Stake): Stake {
  const reason = stake.reason.trim()
  if (!reason) throw new Error(`decision.${name} has no reason: say why it is ${stake.level}`)
  if (reason.length > REASON_CHARS)
    throw new Error(
      `decision.${name}.reason runs ${reason.length} characters; keep it to ${REASON_CHARS}`,
    )
  return { level: stake.level, reason }
}

export function checkDecision(decision: Decision, questions: readonly Question[]): Decision {
  const ask = decision.ask.trim()
  if (!ask) throw new Error('decision has no ask: write the decision in one sentence')
  const index = decision.question
    ? questions.findIndex((q, i) => position(q, i) === decision.question)
    : questions.findIndex((q) => q.kind === 'choice' || q.kind === 'confirm')
  const decided = questions[index]
  if (!decided)
    throw new Error(
      decision.question
        ? `decision names question ${decision.question}, which the card doesn't have`
        : 'decision needs a choice or yes/no question to decide; add one',
    )
  const where = `decision's question ${position(decided, index)}`
  if (decided.kind === 'confirm') {
    if (!decision.pick) throw new Error(`${where} is yes/no: give your pick as pick: "yes" or "no"`)
  } else if (decided.kind === 'choice') {
    if (decision.pick)
      throw new Error(`${where} is a choice: mark your pick recommended instead of pick`)
    const picks = (decided.options ?? []).filter((option) => option.recommended).length
    if (picks !== 1)
      throw new Error(
        `${where} has ${picks === 0 ? 'no option' : `${picks} options`} marked recommended; mark exactly one as your pick`,
      )
  } else
    throw new Error(
      `${where} is a ${decided.kind} question; a decision needs a choice or yes/no question`,
    )
  return {
    ask,
    evidence: checkStake('evidence', decision.evidence),
    ...(decision.reach ? { reach: checkStake('reach', decision.reach) } : {}),
    ...(decision.undo ? { undo: checkStake('undo', decision.undo) } : {}),
    ...(decision.question ? { question: decision.question } : {}),
    ...(decision.pick ? { pick: decision.pick } : {}),
  }
}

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

export const gist = (message: Pick<Message, 'text' | 'questions'>) => {
  const lines = message.questions?.length
    ? [`questions ${message.questions.map((q, i) => `${q.ref ?? i + 1}. ${q.text}`).join('; ')}`]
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
    )}${canSettleEveryOpenQuestion ? `\nWhen the user decides one in your chat, settle it with tools.action({extension: 'messages', action: 'settle', args: { messageId, text }}).` : ''}${keepsOneCard ? '\nA new ask replaces it: put in what still needs their decision.' : ''}`
  const perInputCacheReminder = {
    kind: 'board.open',
    data: { ids: open.map((m) => m.id) },
    model: [{ role: 'user' as const, content: text, timestamp: now }],
  }
  return { entries: [perInputCacheReminder] }
}
