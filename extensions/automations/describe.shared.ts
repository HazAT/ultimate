import type { ConversationId } from '@earendil-works/pi-durable'
import { describeSchedule } from './schedule.shared.ts'
import type { Automation } from './types.shared.ts'

export const EVERY_AGENT = '*'
export const HISTORY = 10

export function describeTrigger(a: Automation): string {
  if (a.schedule) return describeSchedule(a.schedule)
  if (a.event)
    return `on ${a.event.name}${
      a.event.where && Object.keys(a.event.where).length
        ? ` where ${Object.entries(a.event.where)
            .map(([key, value]) => `${key}=${value}`)
            .join(', ')}`
        : ''
    }${a.event.once ? ', once' : ''}`
  return `when ${a.condition!.of === EVERY_AGENT ? 'any agent' : a.condition!.of} context ≥ ${a.condition!.above}%`
}

export const author = (a: Pick<Automation, 'id' | 'createdBy'>) =>
  a.createdBy === 'user'
    ? 'the user'
    : a.createdBy !== undefined
      ? `#${a.createdBy}`
      : /^A\d+$/.test(a.id)
        ? undefined
        : 'Ultimate (built-in)'

export function firedText(a: Automation, detail = '') {
  const by = author(a)
  return `Automation ${a.id} "${a.name}" fired (${describeTrigger(a)})${by ? ` · set up by ${by}` : ''}${detail ? `: ${detail}` : ''}`
}

export const nudgeText = (percent: number) =>
  `You're at ${percent}% of your context window. Compact yourself with the \`compact\` tool when it suits, after the current piece of work, then keep going.`

export const branchLine = (starter: ConversationId) =>
  `Your final answer reaches #${starter}. When nothing needs its attention, end your turn with no text: an empty answer sends nothing.`
