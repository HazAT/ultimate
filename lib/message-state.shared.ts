type Status = {
  reply: boolean
  state: string
  to: number | 'user' | 'remote'
  from?: number | 'user' | 'remote'
  closed?: { replacedBy: number } | { concluded: true }
}

const expectsReply = (message: Status) =>
  message.reply && message.to !== 'remote' && message.from !== 'remote'

export const isOpen = (message: Status) =>
  expectsReply(message) && (message.state === 'sent' || message.state === 'delivered')

export const isOwed = (message: Status) => expectsReply(message) && message.state === 'delivered'

export const openQuestion = (message: Status) => message.to === 'user' && isOwed(message)

export const replacedBy = (message: Status) =>
  message.state === 'dismissed' && message.closed && 'replacedBy' in message.closed
    ? message.closed.replacedBy
    : undefined

export const answerable = (message: Status) =>
  openQuestion(message) || (message.to === 'user' && replacedBy(message) !== undefined)

export const closedWord = (message: Status) =>
  message.state !== 'dismissed' || message.closed === undefined
    ? undefined
    : 'concluded' in message.closed
      ? 'closed'
      : 'replaced'
