import { parseEntryId, offsetEntryId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  SignalState,
  TaskId,
  Cursor,
  SubmissionRecord,
  TaskRecord,
  Tx,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { onCommit } from '../../lib/commits.ts'
import type { JsonValue } from '@earendil-works/chord/json'
import type { Api, AssistantMessage, Model, Models } from '@earendil-works/pi-ai'
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry'
import {
  defineDoc,
  defineExtension,
  defineSignal,
  defineTask,
  GenerationTask,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { oneOf } from '@earendil-works/pi-schema'
import type { ExtensionHost } from '../../server/extensions.ts'
import { rateLimited } from '../../lib/rate-limit.ts'
import { AutomationsApi } from '../automations/api.ts'
import type { Held } from '../automations/api.ts'
import { Messages } from '../messages/api.ts'
import type { Message } from '../messages/api.ts'
import { ChildFailures, Standing } from '../subagents/api.ts'
import { Roots, Tally } from '../lineage/api.ts'
import { WatchdogApi } from './api.ts'
import type { ReportedFailure } from './api.ts'
import type { Failure, Outage } from './refs.ts'
import { FailureEntry, OutageEntry, StandingFailureEntry } from './entries.shared.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

async function isTally(tx: Tx, id: ConversationId) {
  if (!(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots.includes(id)) return false
  return (await tx.doc(Tally, id)).since !== undefined
}

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000]
export const FAILURE_LIMIT = 20
const OUTAGE_SIZE = 3
const OUTAGE_WINDOW_MS = 5 * 60_000
export const PROBE_MS = 30_000
export const NETWORK_PROBE_MS = [PROBE_MS, 60_000, 2 * 60_000, 5 * 60_000]
export const OUTAGE_LIMIT_MS = RETRY_DELAYS_MS.reduce((total, delay) => total + delay, 0)
const HELD_UNTIL_OUTAGE_ENDS_MS = OUTAGE_LIMIT_MS + 5 * 60_000
const OUTAGE_HISTORY = 20
const networkError = (error: string) =>
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|Connection error/i.test(error)

const RETRY = 'watchdog-retry:'
const continuedFailure = (input: SubmissionRecord) =>
  input.requestId?.startsWith(RETRY) ? Number(input.requestId.slice(RETRY.length)) : undefined
const retriesOf = (input: { retried: boolean; retries?: number }) =>
  input.retries ?? (input.retried ? 1 : 0)
const retryDelay = (retries: number) =>
  RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]

const Reported = defineDoc<{ failures: ReportedFailure[] }>({
  kind: 'watchdog.reported',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ failures: [] }),
})

const Receipts = defineDoc<{ highWater?: number; tasks: Record<string, true> }>({
  kind: 'watchdog.receipts',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ tasks: {} }),
})
type Member = {
  conversation: ConversationId
  title: string
  failedTask: number
  task: TaskId
  at: number
  hold?: number
}

type Over = 'back' | 'gave-up'
type Tracked = { failures: Member[]; outage?: TaskId; over?: Over }

const Outages = defineDoc<{ keys: Record<string, Tracked>; outages: Record<string, Outage> }>({
  kind: 'watchdog.outages',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ keys: {}, outages: {} }),
})
export const docs = [Outages]

const OutageOver = defineSignal({
  name: 'watchdog.outage-over',
  version: 1,
  schema: oneOf(['back', 'gave-up']),
})
const heldKey = (task: number, hold = 0) => (hold ? `${task}:${hold}` : String(task))
const waitKey = (task: number) => `wait:${task}`

const isOpen = (tracked: Tracked | undefined): tracked is Tracked & { outage: TaskId } =>
  tracked?.outage !== undefined && tracked.over === undefined

async function outageOpen(tx: Tx, key: string) {
  const tracked = (await tx.doc(Outages, ROOT_CONVERSATION_ID)).keys[key]
  return isOpen(tracked) && (await tx.task(tracked.outage))?.state.status !== 'terminal'
}

async function stillStopped(tx: Tx, conversation: ConversationId, failedTask: number) {
  if (await tx.submissionByRequest(conversation, `${RETRY}${failedTask}`)) return false
  const newest = (
    await tx.scanTasks(
      { conversationId: conversation, kind: GenerationTask.definition.name, order: 'descending' },
      1,
    )
  ).items[0]
  return (
    (await tx.doc(LiveDoc, conversation)).run === undefined &&
    (newest === undefined || newest.id <= failedTask)
  )
}

const continuation = (error: string, failedTask: number) =>
  ({
    type: 'input',
    content: `Your previous run stopped with a provider error (${error}). Continue from where you left off; check what you already did and do not redo it.`,
    requestId: `${RETRY}${failedTask}`,
    whenBusy: 'followUp',
  }) as const

const newestPerConversation = (members: Member[]) => [
  ...new Map(members.map((member) => [member.conversation, member])).values(),
]
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const titled = (members: Member[]) =>
  newestPerConversation(members).map(({ conversation, title }) => ({ conversation, title }))

async function answers(models: Models, model: Model<Api>, signal: AbortSignal) {
  const reply = await models.completeSimple(
    model,
    { messages: [{ role: 'user', content: 'Reply with OK.', timestamp: Date.now() }] },
    { maxTokens: 16, maxRetries: 0, timeoutMs: PROBE_MS, signal },
  )
  if (reply.stopReason === 'aborted') return false
  if (reply.stopReason !== 'error') return true
  const error = reply.errorMessage ?? ''
  return !rateLimited(error) && !diagnose(error, reply).temporary
}

const terminal = { status: 'terminal', outcome: { status: 'completed', result: null } } as const
const reportedReasons = ['model_error', 'no_model', 'interrupted', 'restart_limit']
const failed = (task: TaskRecord<JsonValue, JsonValue, JsonValue>) =>
  task.kind === GenerationTask.definition.name &&
  task.state.status === 'terminal' &&
  task.state.outcome.status === 'failed' &&
  reportedReasons.includes(
    (task.state.outcome.error.detail as { reason?: string } | undefined)?.reason ?? '',
  )
const faultedDelivery = (task: TaskRecord<JsonValue, JsonValue, JsonValue>) =>
  task.kind === 'board.delivery' &&
  task.state.status === 'terminal' &&
  task.state.outcome.status === 'faulted'
const reportable = (task: TaskRecord<JsonValue, JsonValue, JsonValue>) =>
  failed(task) || faultedDelivery(task)
const failedInput = (input: SubmissionRecord) =>
  input.type === 'input' && input.status === 'unanswered' && reportedReasons.includes(input.reason)

async function lastErrorBeforeNextGeneration(tx: Tx, task: Generation, next?: Generation) {
  let upper = sharedOrderTaskEntryBoundary(task.id)
  let assistant: AssistantMessage | undefined
  if (
    task.state.status === 'terminal' &&
    task.state.outcome.status === 'failed' &&
    (task.state.outcome.error.detail as { reason?: string } | undefined)?.reason === 'model_error'
  ) {
    let cursor: Cursor | undefined
    do {
      const page = await tx.scanEntries(
        {
          conversationId: task.conversationId,
          minEntryId: sharedOrderTaskEntryBoundary(task.id),
          ...(next ? { maxEntryId: offsetEntryId(sharedOrderTaskEntryBoundary(next.id), -1) } : {}),
          order: 'descending',
        },
        100,
        cursor,
      )
      const entry = page.items.find((candidate) => candidate.model?.[0]?.role === 'assistant')
      const message = entry?.model?.[0]
      if (message?.role === 'assistant') {
        if (message.stopReason === 'error') {
          upper = entry!.id
          assistant = message
        }
        break
      }
      cursor = page.next
    } while (cursor)
  }
  return { upper, assistant }
}

export function diagnose(error: string, assistant?: AssistantMessage) {
  if (rateLimited(error))
    return {
      hint: 'Still rate limited after Pi’s retries; once the limit resets (or the agent has another model), resume this conversation with a message',
      temporary: false,
    }
  if (/not logged in/i.test(error))
    return { hint: 'Run `claude auth login` in a terminal', temporary: false }
  const missing = /Provider is not configured: ([\w-]+)|No API key (?:found )?for "?([\w-]+)/i.exec(
    error,
  )
  if (missing)
    return {
      hint: `${missing[1] ?? missing[2]} has no login here. Log in again (⌘K → Log in to a provider), or message the conversation: its next run switches to a model that has one`,
      temporary: false,
    }
  // Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts (patched) names a failed replay rewrite.
  if (error.startsWith('Claude Code request rewrite failed: '))
    return {
      hint: 'This history does not map onto Claude Code’s request, so every retry fails the same way; switch this conversation to another model or hand its work to a fresh branch, and report the mismatch',
      temporary: false,
    }
  const provider = /OAuth refresh failed for ([\w-]+)/i.exec(error)?.[1] ?? assistant?.provider
  if (/OAuth refresh failed|invalid_grant/i.test(error))
    return {
      hint: `Log in to ${provider ?? 'the provider'} again: ⌘K → Log in to a provider`,
      temporary: false,
    }
  return {
    temporary:
      /^Incomplete Claude Code upstream response \(status (200|unknown),/.test(error) ||
      error.startsWith('Model stream stalled: ') ||
      !!(assistant && isRetryableAssistantError(assistant)),
  }
}

async function retriesBefore(tx: Tx, recipient: ConversationId, runInputs: SubmissionRecord[]) {
  const continued = runInputs.map(continuedFailure).find((id) => id !== undefined)
  if (continued === undefined) return 0
  if (!Number.isInteger(continued)) return 1
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanTasks(
      { conversationId: recipient, kind: 'watchdog.failure', order: 'descending' },
      500,
      cursor,
    )
    const previous = page.items.find(
      (task) => (task.input as { failedTask?: number }).failedTask === continued,
    )
    if (previous) return retriesOf(previous.input as { retried: boolean; retries?: number }) + 1
    cursor = page.next
  } while (cursor)
  const continuationOfAnUnknownFailureReportsRatherThanLoops = RETRY_DELAYS_MS.length
  return continuationOfAnUnknownFailureReportsRatherThanLoops
}

type Generation = TaskRecord<JsonValue, JsonValue, JsonValue>
const sharedOrderTaskEntryBoundary = (id: Generation['id']) => parseEntryId(Number(id))

type ReceiptsDocState = { highWater?: number; tasks: Record<string, true> }

function pruneReceipts(receipts: ReceiptsDocState) {
  if (receipts.highWater === undefined) return
  for (const id of Object.keys(receipts.tasks))
    if (Number(id) <= receipts.highWater) delete receipts.tasks[id]
}

function advanceCompletedPrefixWatermark(receipts: ReceiptsDocState, tasks: Generation[]) {
  for (const task of tasks) {
    if (task.state.status !== 'terminal') break
    receipts.highWater = task.id
  }
  pruneReceipts(receipts)
}

async function details(tx: Tx, metadata: ExtensionHost['metadata'], task: Generation) {
  const generations: Generation[] = []
  let cursor: Cursor | undefined
  do {
    const page = await tx.scanTasks(
      { conversationId: task.conversationId, kind: GenerationTask.definition.name },
      500,
      cursor,
    )
    generations.push(...page.items)
    cursor = page.next
  } while (cursor)
  const index = generations.findIndex((candidate) => candidate.id === task.id)
  const previous = generations.findLastIndex(
    (candidate) => candidate.id < task.id && failed(candidate),
  )
  const { upper, assistant } = await lastErrorBeforeNextGeneration(tx, task, generations[index + 1])
  const lower =
    previous < 0
      ? 0
      : (await lastErrorBeforeNextGeneration(tx, generations[previous], generations[previous + 1]))
          .upper
  let step = 'model request'
  cursor = undefined
  do {
    const page = await tx.scanEntries(
      { conversationId: task.conversationId, maxEntryId: upper },
      100,
      cursor,
    )
    for (const entry of page.items) {
      const message = entry.model?.[0]
      const call =
        message?.role === 'assistant' &&
        message.content.findLast((part) => part.type === 'toolCall')
      if (call && call.type === 'toolCall') {
        step = call.name
        break
      }
    }
    cursor = page.next
  } while (cursor && step === 'model request')
  const title = (await tx.doc(metadata, task.conversationId)).title ?? 'Untitled'
  return { upper, lower, step, assistant, title }
}

type WatchdogInput = Failure & {
  failedTask: number
  recipient: ConversationId
  temporary: boolean
  until: number
  delivery?: true
  outageKey?: string
  replied?: true
}

type Failing = { provider: string; model: string; network?: true }
type OutageInput = Failing & { error: string; since: number }
const keyOf = ({ provider, model, network }: Failing) =>
  network ? provider : `${provider}/${model}`

export default function watchdog(host: ExtensionHost) {
  const automations = host.need(AutomationsApi)
  const holdRecurringFires: Held = async (tx, automation) => {
    if (!automation.schedule || automation.schedule.kind === 'at') return false
    const { keys, outages } = await tx.doc(Outages, ROOT_CONVERSATION_ID)
    const open = []
    for (const [key, tracked] of Object.entries(keys))
      if (isOpen(tracked) && outages[tracked.outage].network && (await outageOpen(tx, key)))
        open.push(outages[tracked.outage])
    for (const outage of open) outage.skipped++
    return open.length > 0
  }
  const Watchdog = defineTask<
    WatchdogInput,
    { phase: 'wait' } | { phase: 'retry'; hold?: number } | { phase: 'report'; outage?: true },
    null
  >({
    name: 'watchdog.failure',
    version: 1,
    initial: (input) => ({
      phase: input.temporary && retriesOf(input) < RETRY_DELAYS_MS.length ? 'wait' : 'report',
    }),
    phases: {
      wait: (task, runtime, ctx) =>
        runtime.commit(
          () => ({
            status: 'sleeping',
            until: task.input.until,
            signals: [OutageOver.key(waitKey(task.id))],
            checkpoint: { phase: 'retry' },
          }),
          ctx,
        ),
      retry: async (task, runtime, ctx) => {
        const { conversation, failedTask, error, outageKey, replied } = task.input
        const { hold } = task.state.checkpoint
        const valueOf = (state: SignalState<Over> | undefined) =>
          state && 'value' in state ? state.value : undefined
        const signalled =
          valueOf(await runtime.readSignal(OutageOver, heldKey(task.id, hold), ctx)) ??
          valueOf(await runtime.readSignal(OutageOver, waitKey(task.id), ctx))
        let next = 'done' as 'hold' | 'continue' | 'report' | 'done'
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(Outages, ROOT_CONVERSATION_ID)
          const tracked = outageKey === undefined ? undefined : doc.keys[outageKey]
          const over = signalled ?? tracked?.over
          const stopped = await stillStopped(tx, conversation, failedTask)
          if (
            stopped &&
            over === undefined &&
            outageKey !== undefined &&
            (await outageOpen(tx, outageKey))
          ) {
            next = 'hold'
            const nextHold = hold === undefined ? 0 : hold + 1
            const member = tracked!.failures.find((candidate) => candidate.task === task.id)
            if (member) member.hold = nextHold
            else {
              tracked!.failures.push({
                conversation,
                title: task.input.title,
                failedTask,
                task: task.id,
                at: runtime.now(),
                hold: nextHold,
              })
              doc.outages[tracked!.outage!].conversations = titled(tracked!.failures)
            }
            return {
              status: 'sleeping',
              until: runtime.now() + HELD_UNTIL_OUTAGE_ENDS_MS,
              signals: [OutageOver.key(heldKey(task.id, nextHold))],
              checkpoint: { phase: 'retry', hold: nextHold },
            }
          }
          if (stopped && over === 'gave-up' && !replied) {
            next = 'report'
            return { status: 'running', checkpoint: { phase: 'report', outage: true } }
          }
          if (stopped && (over === 'back' || (over === undefined && !replied))) next = 'continue'
          return undefined
        }, ctx)
        if (next === 'hold' || next === 'report') return
        if (next === 'continue')
          await (await runtime.conversation(conversation, ctx))!.submit(
            continuation(error, failedTask),
            ctx,
          )
        await runtime.commit(() => terminal, ctx)
      },
      report: async (task, runtime, ctx) => {
        const { conversation, title, error, step, hint, failedTask, recipient } = task.input
        const ultimate = (await runtime.snapshot(Standing, ROOT_CONVERSATION_ID, ctx))?.ultimate
        const onOutageCard =
          !!task.state.checkpoint.outage && (recipient === conversation || recipient === ultimate)
        const retries = retriesOf(task.input)
        const data: Failure = {
          conversation,
          title,
          error,
          step,
          retried: retries > 0,
          ...(retries > 1 ? { retries } : {}),
          ...(hint ? { hint } : {}),
        }
        const content = `[run failed] #${conversation} "${title}": ${error}. Last step: ${step}.${retries ? ` After ${retries === 1 ? 'one automatic retry' : `${retries} automatic retries`}.` : ''}${hint ? ` ${hint}.` : ''}`
        if (recipient === conversation && !task.input.delivery && !onOutageCard) {
          const own = (await runtime.conversation(conversation, ctx))!
          await own.submit(
            {
              type: 'write',
              requestId: `watchdog-report:${failedTask}`,
              entry: { kind: StandingFailureEntry.kind, data },
            },
            ctx,
          )
        } else if (!onOutageCard) {
          const target = (await runtime.conversation(recipient, ctx))!
          await target.submit(
            {
              type: 'input',
              content: `${content}\nCheck the conversation; resume it with a message, or tell the user if it needs them.`,
              entry: { kind: FailureEntry.kind, data },
              requestId: `watchdog-report:${failedTask}`,
              whenBusy: 'steer',
            },
            ctx,
          )
        }
        await runtime.commit(async (tx) => {
          const reported = await tx.doc(Reported, ROOT_CONVERSATION_ID)
          reported.failures.push({
            ...data,
            at: task.input.until - retryDelay(retries),
          })
          reported.failures.sort((a, b) => b.at - a.at)
          reported.failures.splice(FAILURE_LIMIT)
          return terminal
        }, ctx)
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })

  const Outage = defineTask<
    OutageInput,
    | { phase: 'announce' }
    | { phase: 'probe'; failedProbes?: number }
    | { phase: 'release'; over: Over; members: Member[]; listed: Member[] },
    null
  >({
    name: 'watchdog.outage',
    version: 1,
    initial: () => ({ phase: 'announce' }),
    phases: {
      announce: async (task, runtime, ctx) => {
        let data: Outage | undefined
        await runtime.commit(async (tx) => {
          data = copy((await tx.doc(Outages, ROOT_CONVERSATION_ID)).outages[task.id])
        }, ctx)
        await (await runtime.conversation(runtime.conversationId, ctx))!.submit(
          {
            type: 'write',
            requestId: `watchdog-outage:${task.id}`,
            entry: { kind: OutageEntry.kind, data: data! },
          },
          ctx,
        )
        await runtime.sleepUntil(runtime.now() + PROBE_MS, { phase: 'probe' }, ctx)
      },
      probe: async (task, runtime, ctx) => {
        const { network, since } = task.input
        const failedProbes = (task.state.checkpoint.failedProbes ?? 0) + 1
        const model = runtime.models.getModel(task.input.provider, task.input.model)
        const back =
          model !== undefined &&
          (await answers(runtime.models, model, runtime.signal).catch((error: unknown) => {
            runtime.report(error)
            return false
          }))
        const now = runtime.now()
        await runtime.commit(async (tx) => {
          const { keys, outages } = await tx.doc(Outages, ROOT_CONVERSATION_ID)
          const live = outages[task.id]
          if (!back && model !== undefined && (network || now < since + OUTAGE_LIMIT_MS)) {
            live.at = now
            const delay = network
              ? NETWORK_PROBE_MS[Math.min(failedProbes, NETWORK_PROBE_MS.length - 1)]
              : PROBE_MS
            return {
              status: 'sleeping',
              until: now + delay,
              checkpoint: { phase: 'probe', failedProbes },
            }
          }
          const tracked = keys[keyOf(task.input)]
          const members = tracked?.failures ?? []
          const listed = []
          for (const member of newestPerConversation(members))
            if (
              (await tx.task(member.task))?.state.status !== 'terminal' &&
              (await stillStopped(tx, member.conversation, member.failedTask))
            )
              listed.push(member)
          const over: Over = back ? 'back' : 'gave-up'
          if (tracked?.outage === task.id) tracked.over = over
          Object.assign(live, { state: over, at: now, conversations: titled(listed) })
          return { status: 'running', checkpoint: { phase: 'release', over, members, listed } }
        }, ctx)
      },
      release: async (task, runtime, ctx) => {
        const { over, members, listed } = task.state.checkpoint
        for (const member of members)
          for (const key of [heldKey(member.task, member.hold), waitKey(member.task)])
            await runtime.commit(async (tx) => {
              await tx.signal(member.task, OutageOver, key, over)
              return undefined
            }, ctx)
        let ended: Outage | undefined
        await runtime.commit(async (tx) => {
          const { keys, outages } = await tx.doc(Outages, ROOT_CONVERSATION_ID)
          const key = keyOf(task.input)
          if (keys[key]?.outage === task.id) delete keys[key]
          ended = copy(outages[task.id])
          const finished = Object.keys(outages).filter((id) => outages[id].state !== 'down')
          for (const id of finished.slice(0, -OUTAGE_HISTORY)) delete outages[id]
        }, ctx)
        const data = ended!
        const ultimate = (await runtime.conversation(runtime.conversationId, ctx))!
        if (over === 'back')
          await ultimate.submit(
            {
              type: 'write',
              requestId: `watchdog-outage-back:${task.id}`,
              entry: { kind: OutageEntry.kind, data },
            },
            ctx,
          )
        if (listed.length && over === 'gave-up') {
          const list = data.conversations
            .map(({ conversation, title }) => `#${conversation} "${title}"`)
            .join(', ')
          await ultimate.submit(
            {
              type: 'input',
              content: `[provider outage] ${data.failing} still fails after ${Math.round((data.at - data.since) / 60_000)} minutes (${data.error}). It stopped ${list}. Resume them with a message once it works again, or tell the user if it needs them.`,
              entry: { kind: OutageEntry.kind, data },
              requestId: `watchdog-outage-gave-up:${task.id}`,
              whenBusy: 'steer',
            },
            ctx,
          )
        }
        await runtime.commit(() => terminal, ctx)
      },
    },
    abort: (task, runtime, ctx) =>
      runtime.commit(async (tx) => {
        const { keys, outages } = await tx.doc(Outages, ROOT_CONVERSATION_ID)
        const key = keyOf(task.input)
        if (keys[key]?.outage === task.id) delete keys[key]
        if (outages[task.id]) Object.assign(outages[task.id], { state: 'ended', at: runtime.now() })
        return { status: 'terminal', outcome: { status: 'aborted' } }
      }, ctx),
  })

  async function track(
    tx: Tx,
    failing: Failing & { error: string },
    member: Member,
    open: boolean,
    continuationFailed: boolean,
  ) {
    const { ultimate } = await tx.doc(Standing, ROOT_CONVERSATION_ID)
    const key = keyOf(failing)
    const { keys, outages } = await tx.doc(Outages, ROOT_CONVERSATION_ID)
    const earlier = keys[key]?.over === undefined ? (keys[key]?.failures ?? []) : []
    const failures = [
      ...(open ? earlier : earlier.filter((failure) => failure.at > member.at - OUTAGE_WINDOW_MS)),
      member,
    ]
    if (open) {
      keys[key] = { ...keys[key], failures }
      const live = outages[keys[key].outage!]
      live.failed++
      live.conversations = titled(failures)
      return
    }
    const secondStrike = !!failing.network && continuationFailed
    if (
      !secondStrike &&
      new Set(failures.map((failure) => failure.conversation)).size < OUTAGE_SIZE
    ) {
      keys[key] = { failures }
      return
    }
    const since = failures[0].at
    const outage = await tx.createTask(
      Outage,
      { ...failing, since },
      { conversationId: ultimate, ownership: { kind: 'conversation' }, background: true },
    )
    keys[key] = { failures, outage }
    outages[outage] = {
      id: outage,
      failing: key,
      ...(failing.network ? { network: true } : {}),
      error: failing.error,
      state: 'down',
      since,
      at: member.at,
      conversations: titled(failures),
      failed: failures.length,
      skipped: 0,
    }
  }

  async function detectFaultedDelivery(task: TaskRecord<JsonValue, JsonValue, JsonValue>) {
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (task.id <= (receipts.highWater ?? Infinity) || receipts.tasks[String(task.id)]) return
      receipts.tasks[String(task.id)] = true
      if (task.state.status !== 'terminal' || task.state.outcome.status !== 'faulted') return
      const { message } = task.input as { message: Message }
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const recipient =
        typeof message.from === 'number' && !(await isTally(tx, message.from))
          ? message.from
          : ultimate
      if (recipient === undefined)
        throw new Error('Watchdog needs @ultimate to report a faulted message delivery')
      const conversation = typeof message.to === 'number' ? message.to : recipient
      const title = (await tx.doc(host.metadata, conversation)).title ?? 'Untitled'
      await tx.createTask(
        Watchdog,
        {
          failedTask: task.id,
          conversation,
          recipient,
          title,
          error: `Message ${message.id} to ${typeof message.to === 'number' ? `#${message.to}` : message.to} was not delivered: ${task.state.outcome.error.message}`,
          step: 'message delivery',
          retried: false,
          temporary: false,
          delivery: true,
          until: (task.endedAt ?? Date.now()) + retryDelay(0),
        },
        { conversationId: recipient, ownership: { kind: 'conversation' }, background: true },
      )
    }, context)
  }

  async function detect(
    task: TaskRecord<JsonValue, JsonValue, JsonValue>,
    inputs?: SubmissionRecord[],
  ) {
    if (faultedDelivery(task)) return detectFaultedDelivery(task)
    if (!failed(task)) return
    let submissions = inputs
    if (!submissions) {
      submissions = []
      let cursor: Cursor | undefined
      do {
        const page = await host.scanSubmissions(
          { conversationId: task.conversationId, status: 'unanswered' },
          500,
          cursor,
          context,
        )
        submissions.push(...page.items.filter(failedInput))
        cursor = page.next
      } while (cursor)
    }
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (task.id <= (receipts.highWater ?? Infinity) || receipts.tasks[String(task.id)]) return
      const info = await details(tx, host.metadata, task)
      const runInputs = submissions.filter(
        (input) =>
          failedInput(input) &&
          input.entry !== undefined &&
          (inputs !== undefined || (input.entry > info.lower && input.entry <= info.upper)),
      )
      receipts.tasks[String(task.id)] = true
      const messages = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages
      const replied = runInputs.some((input) => {
        const match = /^board:(\d+)$/.exec(input.requestId ?? '')
        return (
          match &&
          messages.some(
            (message) =>
              message.id === Number(match[1]) && message.reply && message.from !== 'user',
          )
        )
      })
      if (task.state.status !== 'terminal' || task.state.outcome.status !== 'failed') return
      const error = task.state.outcome.error.message
      const { hint, temporary } = diagnose(error, info.assistant)
      const outageCandidate: (Failing & { error: string }) | undefined =
        temporary && info.assistant
          ? {
              provider: info.assistant.provider,
              model: info.assistant.model,
              ...(networkError(error) ? { network: true } : {}),
              error,
            }
          : undefined
      if (replied && !outageCandidate) return
      const child = (await tx.conversation(task.conversationId))!
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const owner = child.owner?.conversationId
      const recipient = owner !== undefined && !(await isTally(tx, owner)) ? owner : ultimate
      if (recipient === undefined)
        throw new Error('Watchdog needs @ultimate to report a failed run')
      const retries = replied ? 0 : await retriesBefore(tx, recipient, runInputs)
      const at = task.endedAt ?? Date.now()
      const openBeforeTableWrites =
        outageCandidate !== undefined && (await outageOpen(tx, keyOf(outageCandidate)))
      const id = await tx.createTask(
        Watchdog,
        {
          failedTask: task.id,
          conversation: child.id,
          recipient,
          title: info.title,
          error,
          step: info.step,
          ...(hint ? { hint } : {}),
          retried: retries > 0,
          retries,
          temporary,
          until: at + (replied ? OUTAGE_WINDOW_MS : retryDelay(retries)),
          ...(outageCandidate ? { outageKey: keyOf(outageCandidate) } : {}),
          ...(replied ? { replied: true } : {}),
        },
        { conversationId: recipient, ownership: { kind: 'conversation' }, background: true },
      )
      if (outageCandidate)
        await track(
          tx,
          outageCandidate,
          { conversation: child.id, title: info.title, failedTask: task.id, task: id, at },
          openBeforeTableWrites,
          retries > 0,
        )
    }, context)
  }

  let recovery = Promise.resolve()
  host.implement(ChildFailures, {
    holds: (reason) => reportedReasons.includes(reason),
    continues: (input) => continuedFailure(input) !== undefined,
    continuations: async (tx, parent, child) => {
      const continuations = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks(
          { conversationId: parent, kind: Watchdog.definition.name },
          500,
          cursor,
        )
        for (const task of page.items) {
          const { conversation, failedTask } = task.input as WatchdogInput
          if (conversation === child)
            continuations.push({ task: task.id, request: `${RETRY}${failedTask}` })
        }
        cursor = page.next
      } while (cursor)
      return continuations
    },
  })
  host.implement(WatchdogApi, {
    failures: async (since) =>
      (
        (await host.harness().snapshot(Reported, ROOT_CONVERSATION_ID, context))?.failures ?? []
      ).filter((failure) => failure.at >= since),
  })
  host.onOpen(async (opened) => {
    opened.defer(automations.hold(holdRecurringFires))
    const unsubscribe = onCommit(host.harness(), (publication) => {
      const inputs = publication.changes.flatMap((change) =>
        change.type === 'submission' && failedInput(change.value) ? [change.value] : [],
      )
      for (const change of publication.changes) {
        if (change.type !== 'task' || !reportable(change.value)) continue
        recovery = recovery
          .then(() =>
            detect(
              change.value,
              inputs.filter((input) => input.conversationId === change.value.conversationId),
            ),
          )
          .catch((error: unknown) => host.notice(`Watchdog recovery failed: ${String(error)}`))
      }
    })
    opened.defer(async () => {
      unsubscribe()
      await recovery
    })
    const tasks = await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (receipts.highWater === undefined) {
        let newest = 0
        let oldestUnfinishedTaskId = Infinity
        let cursor: Cursor | undefined
        do {
          const page = await tx.scanTasks({}, 500, cursor)
          for (const task of page.items) {
            newest = task.id
            if (task.state.status !== 'terminal')
              oldestUnfinishedTaskId = Math.min(oldestUnfinishedTaskId, task.id)
            const failurePredatesWatchdogInstallation = reportable(task)
            if (failurePredatesWatchdogInstallation) receipts.tasks[String(task.id)] = true
          }
          cursor = page.next
        } while (cursor)
        receipts.highWater =
          oldestUnfinishedTaskId === Infinity ? newest : oldestUnfinishedTaskId - 1
        pruneReceipts(receipts)
        return []
      }
      const all = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks({ order: 'descending' }, 500, cursor)
        all.push(...page.items.filter((task) => task.id > receipts.highWater!))
        cursor = (page.items.at(-1)?.id ?? 0) > receipts.highWater ? page.next : undefined
      } while (cursor)
      return all.toReversed()
    }, context)
    for (const task of tasks) await detect(task)
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      advanceCompletedPrefixWatermark(receipts, tasks)
    }, context)
  })
  return defineExtension({
    name: 'watchdog',
    tasks: [Watchdog, Outage],
  })
}
