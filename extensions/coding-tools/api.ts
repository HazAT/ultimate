/** Coding tools: Pi's read, write, edit and bash tools and how the transcript shows them. Core tier, no service. */
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'

export { Committed } from './refs.ts'
export const tier = 'core'

/**
 * On the root: the background groups each conversation started that still run, by conversation → group names. A
 * group leaves when it ends, when its conversation or an owner concludes, or when the process that started it exits.
 */
export const BackgroundGroups = defineDoc<{ started: Record<string, string[]> }>({
  kind: 'coding-tools.background',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ started: {} }),
})
