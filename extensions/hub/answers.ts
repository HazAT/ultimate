import type { EntryId } from '@earendil-works/pi-durable'
import { underwayOf } from '../../lib/underway.shared.ts'
import type { ConversationSummary } from '../../shared/protocol.ts'
import type { OverviewDoc } from '../conversations/refs.ts'
import type { UnreadAnswer } from './refs.ts'

const DAY = 24 * 60 * 60 * 1000
export const SHELF_LIFE = 14 * DAY

type Overview = NonNullable<typeof OverviewDoc.value>
type OverviewRow = Overview['conversations'][string] & { userInput?: { id: EntryId; at: number } }

type UnreadState = Omit<Parameters<typeof underwayOf>[1], 'overview'> & {
  overview?: Record<string, OverviewRow>
  seen?: Record<number, number>
  seenSince?: number | null
  concluded?: readonly number[]
}

type Candidate = Pick<UnreadAnswer, 'conversation' | 'name' | 'at' | 'quiet'> & {
  questionId: number
  answerId: number
  activity?: string
}

export function unreadAnswers(
  conversations: readonly ConversationSummary[],
  state: UnreadState,
  now: number,
): Candidate[] {
  const { overview, seen, seenSince, concluded } = state
  if (seenSince == null || !overview) return []
  const underway = underwayOf(conversations, state)
  const branches = new Map<number, ConversationSummary[]>()
  for (const conversation of conversations) {
    const root = conversation.branchOf?.conversationId
    if (root === undefined) continue
    const siblings = branches.get(root)
    if (siblings) siblings.push(conversation)
    else branches.set(root, [conversation])
  }
  const unread: Candidate[] = []
  for (const { id, parentConversationId, label, title, answerAt } of conversations) {
    if (parentConversationId !== undefined || concluded?.includes(id) || underway(id)) continue
    const row = overview[id]
    const input = row?.userInput
    if (
      !input ||
      row.runState !== 'answered' ||
      row.answerId === undefined ||
      answerAt === undefined
    )
      continue
    if (now - answerAt > SHELF_LIFE) continue
    let threshold = input.at
    let held = false
    for (const branch of branches.get(id) ?? []) {
      if (branch.branchOf!.at <= input.id) continue
      if (underway(branch.id)) {
        held = true
        break
      }
      if (branch.answerAt !== undefined) threshold = Math.max(threshold, branch.answerAt)
    }
    if (held || answerAt <= threshold || (seen?.[id] ?? seenSince) > threshold) continue
    unread.push({
      conversation: id,
      name: label === 'agent' ? (title ?? '@ultimate') : `#${id}`,
      at: answerAt,
      ...(now - answerAt > 3 * DAY && { quiet: true }),
      questionId: input.id,
      answerId: row.answerId,
      activity: row.activity,
    })
  }
  return unread
}

export function firstLine(text: string) {
  return (
    text
      .split('\n')
      .find((line) => line.trim())
      ?.trim() ?? ''
  )
}

export const clip = (text: string) => (text.length > 180 ? `${text.slice(0, 179)}…` : text)

export function answerLead(text: string) {
  return clip(
    firstLine(text)
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-+*]\s+)+/, '')
      .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*`~]|\b__|__\b/g, '')
      .trim(),
  )
}

export const askedLine = (text: string) =>
  firstLine(text.replace(/^\s*(?:Message from user:\s*)?Answer to message \d+[^:\n]*:\s*/i, ''))
