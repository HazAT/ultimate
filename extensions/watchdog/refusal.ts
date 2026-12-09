import type { AssistantMessage, Message } from '@earendil-works/pi-ai'
import type { ContextEdit, EntryRecord } from '@earendil-works/pi-durable'

const SAFETY_REFUSAL_STOP_REASONS = new Set([
  'refusal',
  'content_filter',
  'incomplete.content_filter',
  'SAFETY',
  'PROHIBITED_CONTENT',
])

export const LEFT_OUT = '[Left out: the provider refused the request that carried this message.]'

export const REFUSAL_HINT =
  'The provider refused this message. It is now left out of the context, so the next messages work again; rephrase it to try again'

export const isRefusal = (message: AssistantMessage) =>
  message.stopReason === 'error' && SAFETY_REFUSAL_STOP_REASONS.has(message.rawStopReason ?? '')

const answered = (entry: EntryRecord) =>
  entry.model?.some(
    (message) =>
      message.role === 'assistant' &&
      message.stopReason !== 'error' &&
      message.stopReason !== 'aborted',
  )

const carriesTurnInput = (entry: EntryRecord) =>
  !!entry.model?.some((message) => message.role !== 'assistant') &&
  (entry.input || entry.model.some((message) => message.role === 'toolResult'))

const leftOut = (message: Message): Message =>
  message.role === 'user'
    ? { ...message, content: LEFT_OUT }
    : message.role === 'toolResult'
      ? { ...message, content: [{ type: 'text', text: LEFT_OUT }] }
      : message

export function leaveOutSinceLastAnswer(active: readonly EntryRecord[]): ContextEdit[] {
  const sinceLastAnswer = active.slice(active.findLastIndex(answered) + 1)
  return sinceLastAnswer.filter(carriesTurnInput).map((entry) => ({
    target: entry.id,
    action: 'replace',
    messages: entry.model!.map(leftOut),
  }))
}
