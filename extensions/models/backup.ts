import { clampThinkingLevel } from '@earendil-works/pi-ai'
import { AgentDoc, defineDoc, defineTask, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryDraft, Tx } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { hasLogin } from '../../lib/agents.ts'
import { readFamilies } from '../../lib/families-settings.ts'
import { refName, refOf } from '../../lib/families.shared.ts'
import type { FamilySpec, ModelRef } from '../../lib/families.shared.ts'
import { rateLimited, usageLimit } from '../../lib/rate-limit.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { Family } from './api.ts'
import type { BackupsService } from './api.ts'
import { LimitsDoc } from './refs.ts'
import type { Fallback, Limit, ProviderLimit } from './refs.ts'
import { FallbackEntry, LimitEntry } from './entries.shared.ts'

const LIMIT_CHECK_EVERY_MS = 30 * 60_000
const CACHE_COLD_AFTER_MS = 60 * 60_000
const PROBE_TIMEOUT_MS = 60_000

export const Limits = defineDoc<{ providers: Record<string, ProviderLimit> }>({
  kind: LimitsDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ providers: {} }),
})

type Host = Pick<ExtensionHost, 'modelRuntime' | 'userHome' | 'projectRoot' | 'want'>
type Switch = { from: ModelRef; to: ModelRef; reason: 'limit' | 'back' }

const same = (a: ModelRef | undefined, b: ModelRef) =>
  a?.provider === b.provider && a.modelId === b.modelId

async function familyBackup(host: Host, tx: Tx, id: ConversationId) {
  const name = (await tx.doc(Family, id)).name
  if (!name) return undefined
  const spec: FamilySpec | undefined = (await readFamilies(host.userHome, host.projectRoot))
    .families[name]
  const primary = refOf(spec?.model)
  const backup = refOf(spec?.backup)
  return spec && primary && backup ? { spec, primary, backup } : undefined
}

async function switchModel(host: Host, tx: Tx, id: ConversationId, spec: FamilySpec, move: Switch) {
  const agent = await tx.doc(AgentDoc, id)
  agent.model = { provider: move.to.provider, modelId: move.to.modelId }
  const model = host.modelRuntime.getModel(move.to.provider, move.to.modelId)
  const thinking = spec.thinking ?? agent.thinkingLevel
  if (model && thinking) agent.thinkingLevel = clampThinkingLevel(model, thinking)
  const data: Fallback = { from: refName(move.from), to: refName(move.to), reason: move.reason }
  const content =
    move.reason === 'limit'
      ? `Model ${data.from} hit its usage limit; this conversation now runs on ${data.to}.`
      : `The usage limit of ${data.from} reset; this conversation runs on ${data.to} again.`
  return {
    kind: FallbackEntry.kind,
    data,
    model: [{ role: 'user' as const, content, timestamp: Date.now() }],
  } satisfies EntryDraft
}

async function writeToUltimate(
  tx: Tx,
  ultimate: ConversationId | undefined,
  data: Limit,
  requestId: string,
) {
  if (ultimate === undefined) return
  const entry = await tx.appendEntry(LimitEntry, ultimate, { data })
  await tx.createSubmission({
    conversationId: ultimate,
    requestId,
    type: 'write',
    status: 'done',
    entry: entry.id,
  })
}

async function newestAnswerAt(tx: Tx, id: ConversationId) {
  for (let page = await tx.scanEntries({ conversationId: id }, 200); ;) {
    for (const entry of page.items) {
      const message = entry.model?.[0]
      if (message?.role === 'assistant') return message.timestamp
    }
    if (!page.next) return undefined
    page = await tx.scanEntries({ conversationId: id }, 200, page.next)
  }
}

async function probeError(host: Host, ref: ModelRef) {
  const model = host.modelRuntime.getModel(ref.provider, ref.modelId)
  if (!model) return `${refName(ref)} is not available`
  try {
    const answer = await host.modelRuntime
      .streamSimple(
        model,
        { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] },
        {
          maxTokens: 16,
          cacheRetention: 'none',
          ...(model.reasoning ? { reasoning: 'minimal' } : {}),
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        },
      )
      .result()
    return answer.stopReason === 'error' || answer.stopReason === 'aborted'
      ? answer.errorMessage || answer.stopReason
      : undefined
  } catch (error) {
    return String(error)
  }
}

export function backups(host: Host) {
  const LimitCheck = defineTask<
    { provider: string; model: string; since: number; ultimate?: ConversationId },
    { phase: 'wait' } | { phase: 'check' },
    null
  >({
    name: 'models.limit-check',
    version: 1,
    initial: () => ({ phase: 'wait' }),
    phases: {
      wait: (_task, runtime, ctx) =>
        runtime.sleepUntil(runtime.now() + LIMIT_CHECK_EVERY_MS, { phase: 'check' }, ctx),
      check: async (task, runtime, ctx) => {
        const { provider, model, since, ultimate } = task.input
        if (await probeError(host, refOf(model)!))
          return runtime.sleepUntil(runtime.now() + LIMIT_CHECK_EVERY_MS, { phase: 'check' }, ctx)
        await runtime.commit(async (tx) => {
          const limits = await tx.doc(Limits, ROOT_CONVERSATION_ID)
          delete limits.providers[provider]
          await writeToUltimate(
            tx,
            ultimate,
            { provider, state: 'back' },
            `models.limit:${provider}:${since}:back`,
          )
          return { status: 'terminal', outcome: { status: 'completed', result: null } }
        }, ctx)
      },
    },
    abort: (task, runtime, ctx) =>
      runtime.commit(async (tx) => {
        delete (await tx.doc(Limits, ROOT_CONVERSATION_ID)).providers[task.input.provider]
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, ctx),
  })

  async function markLimited(
    tx: Tx,
    primary: ModelRef,
    error: string,
    ultimate: ConversationId | undefined,
  ) {
    const limits = await tx.doc(Limits, ROOT_CONVERSATION_ID)
    const { provider } = primary
    if (limits.providers[provider]) return
    const since = Date.now()
    limits.providers[provider] = { since, error, model: refName(primary), ultimate }
    await tx.createTask(
      LimitCheck,
      { provider, model: refName(primary), since, ultimate },
      {
        conversationId: ROOT_CONVERSATION_ID,
        ownership: { kind: 'conversation' },
        background: true,
      },
    )
    await writeToUltimate(
      tx,
      ultimate,
      { provider, state: 'limited', error },
      `models.limit:${provider}:${since}`,
    )
  }

  async function backupReady(tx: Tx, backup: ModelRef) {
    const limits = await tx.doc(Limits, ROOT_CONVERSATION_ID)
    return (
      hasLogin(host.modelRuntime.getAvailableSnapshot(), backup) &&
      !limits.providers[backup.provider]
    )
  }

  const service: BackupsService = {
    async switchOnFailure(tx, id, error, ultimate) {
      const usage = usageLimit(error)
      if (!usage && !rateLimited(error)) return false
      const family = await familyBackup(host, tx, id)
      if (!family || (!usage && !family.spec.backupOnRateLimit)) return false
      const { spec, primary, backup } = family
      if (!same((await tx.doc(AgentDoc, id)).model, primary)) return false
      if (id === ultimate || !(await backupReady(tx, backup))) return false
      await markLimited(tx, primary, error, ultimate)
      const entry = await switchModel(host, tx, id, spec, {
        from: primary,
        to: backup,
        reason: 'limit',
      })
      await tx.appendEntry(id, entry)
      return true
    },
  }

  async function followLimit(
    tx: Tx,
    id: ConversationId,
  ): Promise<{ entries: EntryDraft[] } | undefined> {
    const family = await familyBackup(host, tx, id)
    if (!family) return undefined
    const { spec, primary, backup } = family
    const model = (await tx.doc(AgentDoc, id)).model
    const limited = (await tx.doc(Limits, ROOT_CONVERSATION_ID)).providers[primary.provider]
    let move: Switch | undefined
    if (
      same(model, primary) &&
      limited &&
      limited.ultimate !== id &&
      (await backupReady(tx, backup))
    )
      move = { from: primary, to: backup, reason: 'limit' }
    else if (
      same(model, backup) &&
      !limited &&
      hasLogin(host.modelRuntime.getAvailableSnapshot(), primary) &&
      Date.now() - ((await newestAnswerAt(tx, id)) ?? 0) > CACHE_COLD_AFTER_MS
    )
      move = { from: backup, to: primary, reason: 'back' }
    return move && { entries: [await switchModel(host, tx, id, spec, move)] }
  }

  return { service, followLimit, tasks: [LimitCheck] }
}
