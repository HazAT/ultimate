import { openQuestion } from './message-state.shared.ts'

export type Wait =
  | { on: 'work' }
  | { on: 'user' }
  | { on: 'declared'; reason: string }
  | { on: 'timer'; name: string; at: number }

export type WaitFacts = {
  working?: boolean
  messages: readonly {
    from: number | 'user' | 'remote'
    to: number | 'user' | 'remote'
    reply: boolean
    state: string
  }[]
  declared?: readonly { reason: string }[]
  automations?: readonly { name: string; nextAt?: number; subscribers: readonly number[] }[]
}

export function waitsOn(id: number, facts: WaitFacts): Wait | undefined {
  if (facts.working) return { on: 'work' }
  const sent = facts.messages.filter((m) => m.from === id)
  if (sent.some(openQuestion)) return { on: 'user' }
  const [first, ...rest] = facts.declared ?? []
  if (first)
    return {
      on: 'declared',
      reason: rest.length ? `${first.reason} +${rest.length}` : first.reason,
    }
  const timer = facts.automations?.find((a) => a.nextAt !== undefined && a.subscribers.includes(id))
  if (timer?.nextAt !== undefined) return { on: 'timer', name: timer.name, at: timer.nextAt }
  return undefined
}
