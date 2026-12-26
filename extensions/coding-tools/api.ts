/** Coding tools: Pi's read, write, edit and bash tools, background process groups and how the transcript shows them. */
import type { ConversationId, TaskId, Tx } from '@earendil-works/pi-durable'
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { defineApi } from '../../shared/extension-api.ts'

import { BackgroundGroupsDoc, PendingWorkDoc } from './refs.ts'

export type CodingToolsService = {
  /**
   * Inside `tx`, take any running background process groups owned by `conversations` or their owned descendants, and
   * schedule the durable effect that stops them. Taken groups will not wake their conversations when they exit.
   * Returns the effect task id when any groups were taken, or `undefined` when none were running.
   */
  stopBackground(tx: Tx, conversations: ConversationId[]): Promise<TaskId | undefined>
}
/** Coding tools' server service; core tier, so `need` it. */
export const CodingToolsApi = defineApi<CodingToolsService>()('coding-tools')

export { BackgroundEndedEntry, Committed } from './refs.ts'
export const tier = 'core'

/**
 * On the root: the background groups each conversation started that still run, by conversation → group names. A
 * group leaves when it ends, when its conversation or an owner concludes, or when the process that started it exits.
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
