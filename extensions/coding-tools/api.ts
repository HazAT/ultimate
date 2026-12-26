/** Coding tools: Pi's read, write, edit and bash tools and how the transcript shows them. Core tier. */
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { defineApi } from '../../shared/extension-api.ts'

import { BackgroundGroupsDoc, PendingWorkDoc } from './refs.ts'

export { BackgroundEndedEntry, Committed } from './refs.ts'
export const tier = 'core'

export type CodingToolsService = {
  /**
   * Take the background groups `conversations` started, so their end wakes nobody, and stop them in a durable effect.
   * Returns its task, or undefined when none ran.
   */
  stopBackground(tx: Tx, conversations: ConversationId[]): Promise<TaskId | undefined>
}
/** Coding tools' server service; core tier, so `need` it. */
export const CodingToolsApi = defineApi<CodingToolsService>()('coding-tools')

/**
 * On the root: the background groups each conversation started that still run, by conversation → group names. A
 * group leaves when it ends, when `stopBackground` takes it, when its conversation or an owner concludes, or when the
 * process that started it exits.
 */
export const BackgroundGroups = defineDoc<{ started: Record<string, string[]> }>({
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
