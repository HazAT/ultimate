import type { Tx } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { AutomationsApi } from '../automations/api.ts'
import type { Goal } from './refs.ts'

export const SCHEDULE = 'every 30m'
export const reminderName = (goal: number) => `Goal reminder · goal ${goal}`
export const reminderKey = (goal: number) => `goal-reminder-${goal}`

export async function syncReminder(host: ExtensionHost, tx: Tx, goal: Goal) {
  const automations = host.need(AutomationsApi)
  const key = reminderKey(goal.id)
  if (goal.ended) return automations.remove(tx, key)
  goal.reminder = key
  await automations.ensure(tx, {
    key,
    name: reminderName(goal.id),
    schedule: SCHEDULE,
    subscribers: ['@ultimate'],
    enabled: !goal.waiting,
  })
}
