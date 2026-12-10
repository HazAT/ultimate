import { arr, bool, int, obj, opt, str } from '@earendil-works/pi-schema'
import { strEnum } from '../../lib/schema.ts'
import { defineDoc, InboxDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { formatAgo } from '../../lib/format.shared.ts'
import { openQuestion } from '../../lib/message-state.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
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

const youActs = /\byou(?:'ll|'d| will| can| could)?\s+(?:post|send|reply|paste|comment|publish)\b/i
const pointsAbove = /\b(?:see|text|drafts?|drafted|written|wording)\s+above\b/i

function checkWording(where: string, text: string) {
  const above = pointsAbove.exec(text)
  if (above)
    throw new Error(
      `${where} points at "${above[0]}", outside the card: the user answers from the Inbox and may never see the chat. Put the exact text in the message or in an option's preview.`,
    )
}

function checkActor(where: string, text: string) {
  const you = youActs.exec(text)
  if (you)
    throw new Error(
      `${where} says "${you[0]}": on a card the user answers, "you" also reads as an order to you, the agent. Name who acts in the third person, with the user's name: "I post it as <name>" or "<name> posts it themselves (text on their clipboard)".`,
    )
}

export function checkQuestions(questions: Question[]): Question[] {
  if (!questions.length) throw new Error('questions must name at least one question')
  const refs = new Set<string>()
  const texts = new Set<string>()
  return questions.map((question, index) => {
    const where = `question ${question.ref ?? index + 1}`
    const text = question.text.trim()
    if (!text) throw new Error(`${where} has no text`)
    checkWording(where, text)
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
      for (const option of options)
        for (const part of [option.label, option.detail ?? '']) {
          checkWording(`${where}, option "${option.label}",`, part)
          checkActor(`${where}, option "${option.label}",`, part)
        }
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

const DAY = 24 * 60 * 60_000

export const OpenQuestionsNoted = defineDoc<{ ids: number[]; at: number; head?: number }>({
  kind: 'board.open-noted',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ ids: [], at: 0 }),
})

export async function openQuestionsNote(tx: Tx, conversationId: ConversationId, now: number) {
  const standing = await tx.doc(Standing, ROOT_CONVERSATION_ID)
  const canSettleEveryOpenQuestion = standing.ultimate === conversationId
  const keepsOneCard = !Object.values(standing).includes(conversationId)
  const open = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.filter(
    (m) => openQuestion(m) && (canSettleEveryOpenQuestion || m.from === conversationId),
  )
  if (!open.length) return undefined
  const ids = open.map((m) => m.id)
  const noted = await tx.doc(OpenQuestionsNoted, conversationId)
  const head = (await tx.latestHeadMarker(conversationId))?.id
  const sameIds = ids.length === noted.ids.length && ids.every((id, i) => id === noted.ids[i])
  const headMovesBeforeInput = (await tx.doc(InboxDoc, conversationId)).items.some(
    (item) => item.mode === 'write' && item.entry.head !== undefined,
  )
  if (sameIds && head === noted.head && !headMovesBeforeInput && now - noted.at < DAY)
    return undefined
  Object.assign(noted, { ids, at: now }, head === undefined ? {} : { head })
  const asker = (m: Message) => (m.from === conversationId ? '' : ` from #${m.from}`)
  const text = `Open questions to the user, unanswered until they answer or dismiss them:\n${open
    .map(
      (m) =>
        `- message ${m.id}${asker(m)}: ${gist(m)} (asked ${formatAgo(m.at, now, { ago: true })})`,
    )
    .join(
      '\n',
    )}${canSettleEveryOpenQuestion ? `\nWhen the user decides one in your chat, settle it with tools.action({extension: 'messages', action: 'settle', args: { messageId, text }}).` : ''}${keepsOneCard ? '\nA new ask replaces it: put in what still needs their decision.' : ''}\nThey wait in the user's Inbox; this list repeats when it changes, or once a day.`
  const perInputCacheReminder = {
    kind: 'board.open',
    data: { ids },
    model: [{ role: 'user' as const, content: text, timestamp: now }],
  }
  return { entries: [perInputCacheReminder] }
}
