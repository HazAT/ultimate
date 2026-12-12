import { formatTime } from '@/sdk/format.ts'
import { waitsOn } from '../../lib/waits.web.ts'
import type { Wait, WaitFacts } from '../../lib/waits.web.ts'
import type { EntryRecord, ConversationId } from '@earendil-works/pi-durable'
import { closedWord, isOpen, isOwed, openQuestion } from '../../lib/message-state.shared.ts'
import type { DeliveredMessage, MessagesData, Message, Remote } from './refs.ts'

export { closedWord, isOpen, isOwed, openQuestion }

export const remoteLabel = (remote: Pick<Remote, 'project' | 'machine'>) =>
  `@ultimate@${remote.project} on ${remote.machine}`

export function answeredMessages(messages: Message[], conversation: ConversationId, entry: number) {
  return messages.filter((message) => message.to === conversation && message.answer === entry)
}

export const emptyMessages: MessagesData = { messages: [], next: 1 }

type MessageLog = Pick<MessagesData, 'messages'>

export const waitingOnUser = (log: MessagesData) => log.messages.filter(openQuestion).length

export type ConversationState =
  | 'paused'
  | 'working'
  | 'waits'
  | 'awaiting'
  | 'done'
  | 'failed'
  | 'idle'

type Conversation = {
  id: number
  kind: 'primary' | 'subagent' | 'other'
  runState?: 'working' | 'queued' | 'idle' | 'answered' | 'error'
  busy?: boolean
  parked?: boolean
}

export function conversationWait(
  conversation: Conversation,
  log: MessageLog,
  automations?: WaitFacts['automations'],
) {
  return waitsOn(conversation.id, {
    working:
      conversation.busy ||
      conversation.runState === 'working' ||
      conversation.runState === 'queued',
    messages: log.messages,
    automations,
  })
}

export function conversationState(
  conversation: Conversation,
  log: MessageLog,
  automations?: WaitFacts['automations'],
): ConversationState {
  const { id, kind, runState } = conversation
  if (conversation.parked) return 'paused'
  const userActionTakesPriority =
    kind === 'primary'
      ? log.messages.some(openQuestion)
      : kind === 'other' && log.messages.some((m) => m.from === id && openQuestion(m))
  if (userActionTakesPriority) return 'waits'
  const wait = conversationWait(conversation, log, automations)
  if (wait?.on === 'work') return 'working'
  if (runState === 'error') return 'failed'
  if (kind !== 'subagent' && wait && wait.on !== 'user') return 'awaiting'
  if (kind === 'subagent' && runState === 'answered') return 'done'
  return 'idle'
}

export function waitLabel(wait: Wait | undefined) {
  if (!wait) return undefined
  switch (wait.on) {
    case 'work':
      return 'working'
    case 'user':
      return 'waits on you'
    case 'timer':
      return `waits on ${wait.name} · ${formatTime(wait.at)}`
  }
  return undefined
}

export function stateWord(state: ConversationState, waiting = 0, label?: string) {
  if (state === 'waits') return waiting > 0 ? `${waiting} waiting on you` : 'waits on you'
  return state === 'awaiting' ? (label ?? 'waiting') : state
}

export const stateTone: Partial<Record<ConversationState, string>> = {
  paused: 'text-warning',
  working: 'text-brand',
  waits: 'text-amber-700 dark:text-amber-300',
  awaiting: 'text-brand',
  done: 'text-success',
  failed: 'text-error',
}

export const sentBy = (messages: readonly Message[], call: string) =>
  messages.filter(
    (message) =>
      message.to === 'user' &&
      message.call !== undefined &&
      (message.call === call || message.call.startsWith(`${call}/`)),
  )

export const scriptMessaged = (
  call: { id: string; name: string },
  log: Readonly<MessagesData> | null | undefined,
) => call.name === 'codemode' && sentBy(log?.messages ?? [], call.id).length > 0

export function reportOf(messages: readonly Message[], entry: EntryRecord) {
  const answer = entry.model?.[0]
  if (answer?.role !== 'assistant' || answer.stopReason !== 'stop') return undefined
  const content = answer.content
  const isText = (block: (typeof content)[number]) => block.type === 'text' && !!block.text.trim()
  const between = content.slice(content.findIndex(isText), content.findLastIndex(isText) + 1)
  if (!between.length || between.some((block) => block.type !== 'text')) return undefined
  return routedTo(messages, entry)[0]
}

export const routedTo = (messages: readonly Message[], entry: EntryRecord) =>
  messages.filter((m) => m.from === entry.conversationId && m.routed === entry.id)

export const isDismissal = (
  message: Pick<DeliveredMessage, 'reply' | 'dismissed' | 're' | 'text'>,
) =>
  message.dismissed ||
  (message.reply === false &&
    message.re !== undefined &&
    (message.text.startsWith(`The user dismissed your question (message ${message.re}):`) ||
      message.text.startsWith(
        `Your question (message ${message.re}) is closed without an answer:`,
      )))

export const answerTo = (messages: readonly Message[], question: Pick<Message, 'id'>) =>
  messages.findLast((m) => m.from === 'user' && m.re === question.id)

export function openMessages(messages: readonly Message[], id: number) {
  return {
    waiting: messages.filter((m) => m.from === id && typeof m.to !== 'number' && isOwed(m)),
    requests: messages.filter((m) => typeof m.from !== 'number' && m.to === id && isOwed(m)),
    delivering: messages.filter((m) => m.from === id && m.state === 'sent'),
  }
}

export function messageStatus(message: Message) {
  if (message.state === 'failed') return 'failed'
  if (message.state === 'stopped') return 'stopped'
  if (message.state === 'answered') return 'answered'
  if (message.state === 'dismissed') return closedWord(message) ?? 'dismissed'
  if (isOpen(message)) return message.to === 'user' ? 'yours' : 'waiting'
  if (message.state === 'sent') return 'sending'
  return message.re === undefined ? 'one-way' : 'reply'
}

export const sentStatus = (message: Message | undefined, running: boolean) =>
  message ? messageStatus(message) : running ? 'sending' : undefined

export function outgoingState(message: Message | undefined, toUser: boolean, running: boolean) {
  if (!message) return running ? 'sending' : undefined
  if (message.state === 'failed') return 'failed'
  if (message.state === 'stopped') return 'stopped by the user'
  if (message.state === 'answered') return 'answered'
  if (message.state === 'dismissed') return closedWord(message) ?? 'dismissed'
  if (message.state === 'sent') return 'sending'
  if (!message.reply) return 'delivered'
  return toUser ? 'awaiting your reply' : 'awaiting reply'
}

export type Place = 'above' | 'visible' | 'below'

export type Pointer<T> = { count: number; nearest: T }

export function offscreen<T>(questionsInTranscriptOrder: readonly { key: T; place: Place }[]) {
  const above = questionsInTranscriptOrder.filter((q) => q.place === 'above')
  const below = questionsInTranscriptOrder.filter((q) => q.place === 'below')
  return {
    up: above.length ? { count: above.length, nearest: above.at(-1)!.key } : undefined,
    down: below.length ? { count: below.length, nearest: below[0].key } : undefined,
  } satisfies Record<'up' | 'down', Pointer<T> | undefined>
}
