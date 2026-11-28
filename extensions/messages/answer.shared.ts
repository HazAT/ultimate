import type { AssistantMessage } from '@earendil-works/pi-ai'

export const ASK = 'ask'

export const askOf = (message: AssistantMessage) => {
  const call = message.content.find((part) => part.type === 'toolCall' && part.name === ASK)
  if (call?.type !== 'toolCall') return undefined
  const { text } = call.arguments as { text?: unknown }
  return typeof text === 'string' ? text : ''
}

export const answerText = (message: AssistantMessage) =>
  askOf(message) ??
  message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
