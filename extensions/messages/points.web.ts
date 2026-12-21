import type { JSX } from '@solidjs/web'
import { definePoint } from '@/sdk/types.ts'
import type { Answer, Message } from './refs.ts'
import type { WaitFacts } from '../../lib/waits.web.ts'

export const WaitTimers = definePoint<null, WaitFacts['automations']>('messages.wait-timers')

export const MessageExtras = definePoint<{ message: Message }, JSX.Element>('messages.extras')

export const HandoffPrompt = definePoint<{ entry: number }, JSX.Element>('messages.handoff-prompt')

export type OptionMark = { who: string; answers: Answer[]; avatar?: string }

export const OptionMarks = definePoint<{ message: Message }, OptionMark[]>('messages.option-marks')
