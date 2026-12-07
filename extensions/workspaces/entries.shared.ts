import { defineEntry } from '@earendil-works/pi-durable'
import type { LanderEntry, QueueEntry } from './types.ts'

export const LanderLog = defineEntry<LanderEntry>('ultimate.lander')

export const canWithdraw = (entry: QueueEntry) => {
  const steps = entry.steps ?? []
  return (
    entry.state === 'queued' &&
    !entry.landed &&
    !entry.checked &&
    steps.length > 0 &&
    steps.every(({ step }) => step === 'queued')
  )
}
