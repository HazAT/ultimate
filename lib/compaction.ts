import { CompactionTask, DEFAULT_COMPACTION_POLICY, LiveDoc } from '@earendil-works/pi-durable'
import type { CompactionPolicy, ConversationId, Tx } from '@earendil-works/pi-durable'

export function compactionProfile(contextWindow: number): Partial<CompactionPolicy> {
  if (contextWindow >= 1_000_000)
    return { reserveTokens: 32768, keepRecentTokens: 60000, backgroundTokens: 131072 }
  if (contextWindow >= 500_000)
    return { reserveTokens: 32768, keepRecentTokens: 40000, backgroundTokens: 65536 }
  return {}
}

export function compactsAt(contextWindow: number) {
  const { reserveTokens, backgroundTokens } = {
    ...DEFAULT_COMPACTION_POLICY,
    ...compactionProfile(contextWindow),
  }
  return contextWindow - reserveTokens - backgroundTokens
}

export async function compacting(tx: Tx, id: ConversationId) {
  const unsettledStatuses = ['pending', 'running', 'waiting', 'sleeping', 'completing'] as const
  for (const status of unsettledStatuses)
    if (
      (await tx.scanTasks({ conversationId: id, kind: CompactionTask.definition.name, status }, 1))
        .items.length
    )
      return true
  return false
}

export async function admitCompaction(tx: Tx, id: ConversationId, instructions?: string) {
  if (await compacting(tx, id)) throw new Error(`#${id} is already compacting`)
  // Pi upstream: @earendil-works/pi-durable@1.10.0 src/harness/compaction.ts — inline unexported createCompaction for atomic admission.
  const created = await tx.createTask(
    CompactionTask,
    { reason: 'manual', instructions },
    { ownership: { kind: 'conversation' }, conversationId: id, background: false },
  )
  ;((await tx.doc(LiveDoc, id)).compactions ??= []).push({
    taskId: created,
    trigger: 'manual',
    blocking: false,
    attempt: 1,
  })
  return created
}
