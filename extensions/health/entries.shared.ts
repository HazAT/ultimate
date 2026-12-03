import { defineEntry } from '@earendil-works/pi-durable'
import type { Outage } from './refs.ts'

export const OutageEntry = defineEntry<Outage>('health.outage')
