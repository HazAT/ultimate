type Status = {
  reply: boolean
  state: string
  to: number | 'user' | 'remote'
  from?: number | 'user' | 'remote'
}

const expectsReply = (message: Status) =>
  message.reply && message.to !== 'remote' && message.from !== 'remote'

export const isOpen = (message: Status) =>
  expectsReply(message) && (message.state === 'sent' || message.state === 'delivered')

export const isOwed = (message: Status) => expectsReply(message) && message.state === 'delivered'

export const openQuestion = (message: Status) => message.to === 'user' && isOwed(message)
