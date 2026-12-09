import { defineEntry } from '@earendil-works/pi-durable'

export const StartEntry = defineEntry<{
  instructions?: string
  facts: {
    project: { name: string; path: string }
    firstRun: boolean
    projectUndecided: boolean
    gitReason?: string
  }
}>('onboarding.start')

export const WalkthroughEntry = defineEntry<Record<string, never>>('walkthrough.start')

export const ChoiceEntry = defineEntry<{
  card: string
  summary: string
  toolCallId: string
  missing?: string[]
}>('onboarding.choice')
