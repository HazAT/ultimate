/** Coding tools: Pi's read, write, edit and bash tools and how the transcript shows them. Core tier. */
import type { ConversationId } from '@earendil-works/pi-durable'
import { defineDoc } from '@earendil-works/pi-durable'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { defineApi } from '../../shared/extension-api.ts'

import { BackgroundGroupsDoc, PendingWorkDoc } from './refs.ts'

export { Committed } from './refs.ts'
export const tier = 'core'

/** Context passed to each registered `bash` environment provider before a command spawns. */
export type BashEnvInput = {
  /** The conversation invoking `bash`. */
  conversationId: ConversationId
  /** The command string being executed. */
  command: string
  /** The working directory the command runs in. */
  cwd: string
  /** True when the command runs as a detached background group (`background: true`). */
  background: boolean
}

/** Extra environment variables for one `bash` invocation (`undefined` omits the key or clears an earlier provider's value). */
export type BashEnvValues = Record<string, string | undefined>

/** Produces per-invocation environment variables for `bash` without rewriting the command string. */
export type BashEnvProvider = (
  input: BashEnvInput,
  signal?: AbortSignal,
) => BashEnvValues | undefined | Promise<BashEnvValues | undefined>

/** Service offered by `coding-tools` for extending shell execution. */
export type CodingToolsService = {
  /**
   * Register a per-conversation environment provider for foreground and background `bash` calls under `key`.
   * Re-registering the same `key` replaces the previous provider; returns a disposer for `onClose`.
   */
  registerBashEnv(key: string, provider: BashEnvProvider): () => void
}

/** The `coding-tools` service; core tier, so extensions may `need` it. */
export const CodingTools = defineApi<CodingToolsService>()('coding-tools')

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
