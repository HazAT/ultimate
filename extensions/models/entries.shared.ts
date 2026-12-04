import { defineEntry } from '@earendil-works/pi-durable'
import type { Fallback, Limit } from './refs.ts'

export const FallbackEntry = defineEntry<Fallback>('models.fallback')
export const LimitEntry = defineEntry<Limit>('models.limit')
