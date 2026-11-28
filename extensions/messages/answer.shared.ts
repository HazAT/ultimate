import type { AssistantMessage } from '@earendil-works/pi-ai'

export const ASK = 'ask'

export const askedIn = (message: AssistantMessage) =>
  message.content.some((part) => part.type === 'toolCall' && part.name === ASK)

export function answerText(message: AssistantMessage, asked: readonly string[] = []) {
  const call = message.content.find(
    (part) => part.type === 'toolCall' && part.name === ASK && asked.includes(part.id),
  )
  if (call?.type === 'toolCall') {
    const { text } = call.arguments as { text?: unknown }
    return typeof text === 'string' ? text : ''
  }
  return message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
}
