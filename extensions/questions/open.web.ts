import type { ConversationId } from '@earendil-works/pi-durable'
import { answerable, openQuestion } from '../../lib/message-state.shared.ts'
import type { Question } from '../messages/refs.ts'
import { cardKey, openQuestions as stillOpen } from '../../lib/question-cards.shared.ts'
import type { CardState } from './state.web.ts'

export type Message = {
  id: number
  from: number | 'user' | 'remote'
  to: number | 'user' | 'remote'
  reply: boolean
  state: string
  questions?: Question[]
  settled?: string[]
  closed?: { replacedBy: number } | { concluded: true }
}

export const waitsOnUser = (message: Message) => openQuestion(message)

export { answerable }

export function openQuestions(message: Message) {
  return answerable(message) ? stillOpen(message) : []
}

export const waiting = <M extends Message>(messages: readonly M[]) =>
  messages.filter(waitsOnUser).toReversed()

export function newestAsked(messages: readonly Message[]) {
  return messages.findLast((message) => waitsOnUser(message) && !!message.questions?.length)?.id
}

export const keyCard = (conversation: ConversationId | undefined, messages: readonly Message[]) => {
  const id = newestAsked(messages.filter((message) => message.from === conversation))
  return id === undefined ? undefined : cardKey(id)
}

export function forgetSettled(cards: Record<string, CardState>, messages: readonly Message[]) {
  const open = new Set(
    messages.flatMap((message) => (answerable(message) ? [cardKey(message.id)] : [])),
  )
  const kept = Object.entries(cards).filter(([card]) => open.has(card))
  const keepStoreIdentityWhenNothingSettled = kept.length === Object.keys(cards).length
  return keepStoreIdentityWhenNothingSettled ? cards : Object.fromEntries(kept)
}
