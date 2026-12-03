import { defineEntry } from '@earendil-works/pi-durable'
import type { Outage, Recovered } from './refs.ts'

export const OutageEntry = defineEntry<Outage>('health.outage')

export const RecoveredEntry = defineEntry<Recovered>('health.recovered')
