import { defineEntry } from '@earendil-works/pi-durable'
import type { Failure } from './refs.ts'

export const FailureEntry = defineEntry<Failure>('watchdog.failure')

export const StandingFailureEntry = defineEntry<Failure>('watchdog.standing-failure')

export const IdleEntry = defineEntry<{ text: string }>('watchdog.idle')

export const LeftOutEntry = defineEntry<{ entries: number[] }>('watchdog.left-out')
