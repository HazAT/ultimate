/** Coding tools: Pi's read, write, edit and bash tools and how the transcript shows them. Core tier, no service. */
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'

import { BackgroundGroupsDoc, PendingWorkDoc } from './refs.ts'

export { Committed } from './refs.ts'
export const tier = 'core'

/**
 * On the root: the background groups each conversation started that still run, by conversation → group names, and in
 * `awaited` the names of those started with `awaited: true`, which the conversation ends its turn to wait for. A
 * group leaves when it ends, when its conversation or an owner concludes, or when the process that started it exits.
 */
export const BackgroundGroups = defineDoc<{
  started: Record<string, string[]>
  awaited?: string[]
}>({
  kind: BackgroundGroupsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ started: {} }),
})

/** On the root: test tasks that still owe a conversation an input, by conversation → task key → kind. */
export const PendingWork = defineDoc<{ pending: Record<string, Record<string, 'test'>> }>({
  kind: PendingWorkDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ pending: {} }),
})
