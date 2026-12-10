import { defineEntry } from '@earendil-works/pi-durable'
import type { ToUltimateInput, ToUltimateSent } from './refs.ts'

export const InputEntry = defineEntry<ToUltimateInput>('to-ultimate.input')

export const SentEntry = defineEntry<ToUltimateSent>('to-ultimate.sent')

export const addressedToUltimate = (text: string) => /^@ultimate(?![\w-])/i.test(text.trimStart())
