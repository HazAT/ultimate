import type { AutomationListItem } from './refs.ts'

type Standing = Readonly<Record<string, number>> | null | undefined

export function recipients(a: Pick<AutomationListItem, 'subscribers'>, standing: Standing) {
  return a.subscribers.flatMap((subscriber) => {
    const id =
      typeof subscriber === 'number' ? subscriber : standing?.[subscriber.replace(/^@/, '')]
    return id === undefined ? [] : [id]
  })
}

export function armedFor(
  automations: readonly AutomationListItem[] | undefined,
  standing: Standing,
  conversation: number | undefined,
) {
  if (conversation === undefined) return []
  return (automations ?? []).filter(
    (a) => a.enabled && recipients(a, standing).includes(conversation),
  )
}

export function timerWaits(
  automations: readonly AutomationListItem[] | undefined,
  standing: Standing,
) {
  return (automations ?? [])
    .filter((a) => a.enabled && a.schedule?.kind === 'at')
    .map((a) => ({ name: a.name, nextAt: a.nextAt, subscribers: recipients(a, standing) }))
}
