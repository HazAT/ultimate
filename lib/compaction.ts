import { CompactionTask, DEFAULT_COMPACTION_POLICY, LiveDoc } from '@earendil-works/pi-durable'
import type {
  CompactionPolicy,
  CompactionSettings,
  ConversationId,
  ModelRef,
  Tx,
} from '@earendil-works/pi-durable'
import type { SettingsManager } from '@earendil-works/pi-coding-agent'

export function compactionProfile(contextWindow: number): Partial<CompactionPolicy> {
  if (contextWindow >= 1_000_000)
    return { reserveTokens: 32768, keepRecentTokens: 60000, backgroundTokens: 131072 }
  if (contextWindow >= 500_000)
    return { reserveTokens: 32768, keepRecentTokens: 40000, backgroundTokens: 65536 }
  return {}
}

export function harnessCompaction(
  settings: SettingsManager,
  contextWindow: (provider: string, modelId: string) => number | undefined,
): CompactionSettings {
  const configured = settings.getSettings().compaction?.modelOverrides ?? {}
  const lazilyResolvedModelOverrides = new Proxy(configured, {
    get(entries, key) {
      if (typeof key !== 'string' || !key.includes('/')) return Reflect.get(entries, key)
      const slash = key.indexOf('/')
      const window = contextWindow(key.slice(0, slash), key.slice(slash + 1)) ?? 0
      return { ...compactionProfile(window), ...entries[key] }
    },
  })
  return { ...settings.getCompactionSettings(), modelOverrides: lazilyResolvedModelOverrides }
}

export function compactsAt(
  harness: CompactionSettings,
  model: ModelRef,
  contextWindow: number,
  conversation?: CompactionSettings,
) {
  // Pi upstream: @earendil-works/pi-durable@1.10.0 src/harness/compaction.ts — compactionPolicy's layering, unexported.
  const key = `${model.provider}/${model.modelId}`
  const { modelOverrides, ...general } = harness
  const conversationModel = conversation?.modelOverrides?.[key]
  const layers = [conversationModel, modelOverrides?.[key], conversation]
  const field = <K extends keyof CompactionPolicy>(name: K) =>
    layers.find((layer) => layer?.[name] !== undefined)?.[name] ??
    general[name] ??
    DEFAULT_COMPACTION_POLICY[name]
  const enabled =
    conversationModel?.enabled ?? (conversation?.enabled === false ? false : field('enabled'))
  return enabled ? contextWindow - field('reserveTokens') - field('backgroundTokens') : null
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
