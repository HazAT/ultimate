import type { ConversationId } from '@earendil-works/pi-durable'
import { describeSchedule } from './schedule.shared.ts'
import type { Automation, Prompt } from './types.shared.ts'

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

const count = (n: number, digits = 1) =>
  Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: digits }).format(n)

export function nudgePrompt(usage: {
  percent: number
  tokens?: number
  window?: number
  compactsAt?: number | null
}): Prompt {
  const fill =
    usage.tokens !== undefined && usage.window !== undefined
      ? ` · ${count(usage.tokens)} of ${count(usage.window)}`
      : ''
  const automatic =
    usage.compactsAt === null
      ? 'Automatic compaction is off here, so compact when it suits.'
      : `It compacts by itself${usage.compactsAt === undefined ? '' : ` at about ${count(usage.compactsAt, 0)}`}; you shouldn't even notice.`
  return {
    title: `Context at ${Math.round(usage.percent)}%${fill}`,
    body: `Compacting is normal and nothing breaks: memories stay forever, older detail is summarized, and anything forgotten can always be looked up in old conversations. ${automatic}`,
    actions: [
      { label: 'Self-improve, then compact', text: 'Run a self-improvement pass, then compact.' },
      { label: 'Compact now', text: 'Compact now.' },
    ],
  }
}

export const branchLine = (starter: ConversationId) =>
  `Your final answer reaches #${starter}. When nothing needs its attention, end your turn with no text: an empty answer sends nothing.`
