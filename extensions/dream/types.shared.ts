import type { ConversationId } from '@earendil-works/pi-durable'
import type { ConversationSummary } from '../../shared/protocol.ts'
import type { MemoryItem } from '../lineage/refs.ts'
import type { Todo } from '../todos/refs.ts'
import type { ModelThinkingLevel } from '@earendil-works/pi-ai'
import type { Automation, CreateArgs, Schedule } from '../automations/refs.ts'
import type { Ask } from './refs.ts'

export type Seed = {
  from: { name: string; number: number }
  learned: string[]
  memories: Record<string, MemoryItem>
  todos: Pick<Todo, 'text' | 'owner'>[]
  questions: {
    text: string
    ref: string
    from?: ConversationId
    options?: { label: string; key?: string; recommended?: boolean }[]
  }[]
  open: { id: ConversationId; title: string; label?: string }[]
  automations: {
    name: string
    prompt?: string
    subscribers?: string[]
    schedule?: Schedule
    event?: CreateArgs['event']
    condition?: CreateArgs['condition']
    agent?: string
    model?: { provider: string; modelId: string }
    thinking?: ModelThinkingLevel
  }[]
  scripts: {
    id: string
    scope?: 'project'
    name: string
    ask: string
    key?: string
    state?: NonNullable<Automation['script']>['state']
    once?: boolean
    secrets?: string[]
    subscribers?: string[]
    prompt?: string
    agent?: string
    model?: { provider: string; modelId: string }
    thinking?: ModelThinkingLevel
  }[]
  counts: {
    memories: number
    todos: number
    questions: number
    automations: number
    scripts: number
  }
  builtIn?: BuiltInSeed | null
  builtInPause?: BuiltInSeed | null
  continues: { conversation: ConversationId; handoff: string }
}

type BuiltInSeed = { enabled: boolean; condition?: CreateArgs['condition'] }

export const PASSES = ['memory', 'failures', 'tools', 'corrections', 'codify', 'project'] as const
export type PassName = (typeof PASSES)[number]

export function busyElsewhere(conversations: readonly ConversationSummary[]) {
  return conversations
    .filter((item) => item.busy)
    .map((item) => ({ id: item.id, title: item.title ?? `#${item.id}` }))
}

export function askWaits(ask: Ask | undefined, othersRunning: number, now: number) {
  if (!ask) return false
  const snooze = ask.snooze
  if (!snooze) return true
  return 'idle' in snooze ? othersRunning === 0 : snooze.until <= now
}
