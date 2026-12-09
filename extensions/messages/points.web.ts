import type { JSX } from '@solidjs/web'
import { definePoint } from '@/sdk/types.ts'
import type { Message } from './refs.ts'
import type { WaitFacts } from '../../lib/waits.web.ts'

export const WaitTimers = definePoint<null, WaitFacts['automations']>('messages.wait-timers')

export const MessageExtras = definePoint<{ message: Message }, JSX.Element>('messages.extras')

export const CardActions = definePoint<{ message: Message }, JSX.Element>('messages.card-actions')

export const HandoffPrompt = definePoint<{ entry: number }, JSX.Element>('messages.handoff-prompt')
