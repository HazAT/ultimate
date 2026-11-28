import { defineEntry } from '@earendil-works/pi-durable'
import type { Failure, Outage } from './refs.ts'

export const FailureEntry = defineEntry<Failure>('watchdog.failure')

export const OutageEntry = defineEntry<Outage>('watchdog.outage')

export const StandingFailureEntry = defineEntry<Failure>('watchdog.standing-failure')

export const IdleEntry = defineEntry<{ text: string }>('watchdog.idle')
