import type { ConversationId, EntryId, TaskId } from '@earendil-works/pi-durable'

type StandingAgentName = string
export type TriggerEvent = { name: string; description: string; fields: Record<string, string> }

export type Schedule =
  | { kind: 'cron'; expr: string; tz: string }
  | { kind: 'at'; time: string }
  | { kind: 'every'; ms: number }
export type Subscriber = ConversationId | StandingAgentName
export type Where = Record<string, string | number | boolean>
export type EventTrigger = { name: string; where?: Where; once?: boolean }
export type Condition = { metric: 'context'; of: string; above: number }
export type PromptAction = { label: string; text: string }
export type Prompt = { title: string; body?: string; actions: PromptAction[] }
export type ShownPrompt = Prompt & { id: string; name: string; at: number }
export type Automation = {
  id: string
  name: string
  enabled: boolean
  createdAt: number
  updatedAt: number
  schedule?: Schedule
  event?: { name: string; where?: Where; once?: boolean; sinceEvent: number; afterEntry?: EntryId }
  condition?: Condition & { armed: boolean; value?: number; nudged?: ConversationId[] }
  subscribers: Subscriber[]
  prompt?: Prompt
  nextAt?: number
  scheduler?: TaskId
  fires: number
  lastFireAt?: number
  createdBy?: ConversationId | 'user'
  history?: Fire[]
}
export type Fire = { fire: number; at: number; text: string; to: ConversationId[] }
export type AutomationListItem = Automation & { trigger: string }
export type Trigger =
  | { schedule: string; event?: undefined; condition?: undefined }
  | { event: EventTrigger; schedule?: undefined; condition?: undefined }
  | { condition: Condition; schedule?: undefined; event?: undefined }
export type CreateArgs = {
  name: string
  schedule?: string
  event?: EventTrigger
  condition?: Condition
  subscribers?: Subscriber[]
  prompt?: Prompt
}
export type Definition = {
  key: string
  name: string
  subscribers: Subscriber[]
  enabled?: boolean
  startPaused?: boolean
} & Trigger
export type Args = Partial<CreateArgs> & { action: string; id?: string; enabled?: boolean }
export const STANDING = /^@[a-zA-Z0-9_-]+$/
