import type {
  SideChatCatchUpKind,
  SideChatCaughtUp,
  SideChatEndReason,
  SideChatSourceSession,
} from './refs.ts'

const caughtUpNouns: Record<SideChatCatchUpKind, [string, string]> = {
  landing: ['landing', 'landings'],
  answer: ['answer', 'answers'],
  summary: ['summary', 'summaries'],
  message: ['message', 'messages'],
  reply: ['reply', 'replies'],
}

export function caughtUpLine(data: SideChatCaughtUp) {
  const parts = (Object.keys(caughtUpNouns) as SideChatCatchUpKind[]).flatMap((kind) => {
    const count = data.counts[kind]
    return count ? [`${count} ${caughtUpNouns[kind][count === 1 ? 0 : 1]}`] : []
  })
  return `caught up: ${parts.join(', ')}${data.more ? ' and earlier' : ''}`
}

export interface TabKey {
  key: string
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  isComposing: boolean
}

export function togglesSideMode(event: TabKey, popup: boolean) {
  return (
    event.key === 'Tab' &&
    !event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.isComposing &&
    !popup
  )
}

export function sourceName(
  source: number,
  standing: Readonly<Record<string, number>> | null | undefined,
  title: string | undefined,
) {
  const name = Object.keys(standing ?? {}).find((key) => standing?.[key] === source)
  if (name) return `@${name}`
  return title?.trim() ? `#${source} ${title.trim()}` : `#${source}`
}

const reasons = {
  quiet: (minutes: number) => `ended after ${minutes} min quiet`,
  fresh: () => 'closed',
  answered: () => 'answered the card',
  handoff: () => 'handed off',
}

export function closingReason(reason: SideChatEndReason, minutes: number) {
  return reasons[reason](minutes)
}

export function closing(last: NonNullable<SideChatSourceSession['last']>, minutes: number) {
  return {
    reason: closingReason(last.reason, minutes),
    handback:
      last.reason === 'handoff'
        ? 'brief sent'
        : last.reason === 'answered' && last.failed
          ? 'answer not sent'
          : last.summary
            ? 'summary sent'
            : last.failed
              ? 'summary failed'
              : 'nothing to hand back',
  }
}
