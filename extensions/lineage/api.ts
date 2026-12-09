/**
 * Lineage: branches fork @ultimate's context for one feature or fix, notes carry news between conversations without
 * waking them, and @ultimate keeps the project memory.
 */
import type { ConversationId, EntryId, TaskId } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import { defineDoc } from '@earendil-works/pi-durable'
import { defineApi } from '../../shared/extension-api.ts'
import { MemoryDoc } from './refs.ts'
import type { MemoryItem } from './refs.ts'
import type { BranchInput, leaveNote, startBranch } from './server.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

/** The project memory by slug (see `MemoryDoc`), on @ultimate's conversation. */
export const Memory = defineDoc<{ memories: Record<string, MemoryItem> }>({
  kind: MemoryDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ memories: {} }),
})

export type BranchState = { from: ConversationId; at: EntryId; intent: string }
/**
 * A branch's origin and prompt, written in its forking commit; absent on conversations made otherwise. Read it to tell
 * a lineage branch from other conversations, before its first run.
 */
export const Branch = defineDoc<{ branch?: BranchState }>({
  kind: 'lineage.branch',
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({}),
})

export type LineageService = {
  /** Fork conversation `input.from` at entry `input.at` as a branch with its prompt as first input; returns its id. */
  branch: (input: BranchInput, ctx: Context) => ReturnType<typeof startBranch>
  /**
   * The entry before the assistant message whose tool call `api` runs: where a fork of the caller's context ends,
   * without the unanswered call.
   */
  historyBeforeCall: (
    api: {
      conversationId: ConversationId
      taskId: TaskId
      getTask: (id: TaskId, ctx: Context) => Promise<{ input: unknown } | undefined>
    },
    ctx: Context,
  ) => Promise<EntryId>
  /** Leave `text` in conversation `to` for its next turn, without waking it. */
  leaveNote: (
    to: ConversationId,
    text: string,
    source?: Parameters<typeof leaveNote>[3],
  ) => ReturnType<typeof leaveNote>
  /** Apply memory `ops` to the project memory in one atomic batch, written at `now`; returns what changed. */
  remember: (ops: readonly unknown[], ctx: Context, now?: number) => Promise<string>
  /** The project memory, empty before @ultimate started. */
  memories: (ctx: Context) => Promise<Record<string, MemoryItem>>
}
export { Branched } from './refs.ts'

export type MemorySearchService = {
  /** The slugs of `memories` that `query` is about, best first, at most five; throws when no search is possible. */
  search(
    query: string,
    memories: Record<string, MemoryItem>,
    signal: AbortSignal,
  ): Promise<string[]>
}
/** The extension point the `memory` tool's `query` searches through; recall provides it with classify. */
export const MemorySearch = defineApi<MemorySearchService>()('lineage.memory-search')

/** Branches, notes and project memory; core, so `need` it. */
export const LineageApi = defineApi<LineageService>()('lineage')
export const tier = 'core'
