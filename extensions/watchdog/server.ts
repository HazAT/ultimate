import { parseEntryId, parseTaskId, offsetEntryId } from '../../lib/ids.shared.ts'
import type {
  ConversationId,
  Cursor,
  SubmissionRecord,
  TaskRecord,
  Tx,
} from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { onCommit } from '../../lib/commits.ts'
import type { JsonValue } from '@earendil-works/chord/json'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry'
import {
  defineDoc,
  defineExtension,
  defineTask,
  GenerationTask,
  hook,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { rateLimited } from '../../lib/rate-limit.ts'
import { expiredCredential } from '../../lib/expired-credential.ts'
import { Messages } from '../messages/api.ts'
import type { Message } from '../messages/api.ts'
import { ChildFailures, Standing } from '../subagents/api.ts'
import { RunFailed } from '../inbox/api.ts'
import { Recover, WatchdogApi } from './api.ts'
import type { ReportedFailure } from './api.ts'
import type { Failure } from './refs.ts'
import { FailureEntry, LeftOutEntry, StandingFailureEntry } from './entries.shared.ts'
import { isRefusal, leaveOutSinceLastAnswer, REFUSAL_HINT } from './refusal.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'
import { createWake } from './wake.ts'
import type { Wake } from './wake.ts'

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000]
export const FAILURE_LIMIT = 20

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

const Receipts = defineDoc<ReceiptsDocState>({
  kind: 'watchdog.receipts',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: checkpointEvery(100),
  initial: () => ({ tasks: {} }),
})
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
  if (assistant && isRefusal(assistant)) return { hint: REFUSAL_HINT, temporary: false }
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
      hint: `${missing[1] ?? missing[2]} has no login here. [Log in to a provider](#open-auth.login) again, or message the conversation: its next run switches to a model that has one`,
      temporary: false,
    }
  // Pi upstream: @earendil-works/pi-claude-code@0.1.0 src/claude-cli.ts (patched) names a failed replay rewrite.
  if (error.startsWith('Claude Code request rewrite failed: '))
    return {
      hint: 'This history does not map onto Claude Code’s request, so every retry fails the same way; switch this conversation to another model or hand its work to a fresh branch, and report the mismatch',
      temporary: false,
    }
  const provider = /OAuth refresh failed for ([\w-]+)/i.exec(error)?.[1] ?? assistant?.provider
  const expired = expiredCredential(error)
  if (expired)
    return {
      hint: `The ${provider ?? 'provider'} credential expired, so every retry fails the same way: ${expired.renewAt ? `generate a new one at ${expired.renewAt}` : `log in to ${provider ?? 'the provider'} again ([Log in to a provider](#open-auth.login))`}, then resume this conversation with a message`,
      temporary: false,
    }
  if (/OAuth refresh failed|invalid_grant/i.test(error))
    return {
      hint: `Log in to ${provider ?? 'the provider'} again: [Log in to a provider](#open-auth.login)`,
      temporary: false,
    }
  return {
    temporary:
      /^Incomplete Claude Code upstream response \(status (200|unknown),/.test(error) ||
      error.startsWith('Model stream stalled: ') ||
      !!(assistant && isRetryableAssistantError(assistant)),
  }
}

const STALL = /^Model stream stalled: (\S+) (.+) for (\d+) s/

function repeatedStall(error: string, previous?: string) {
  const stall = STALL.exec(error)
  if (!stall || error !== previous) return undefined
  return {
    hint: `${stall[1]} stalled twice in a row (${stall[2]} for ${stall[3]} s), so the watchdog stopped continuing it. This is a provider stall, not a login problem: switch this conversation to another model, or resume it with a message once ${stall[1]} answers again`,
    temporary: false,
  }
}

async function continuedFrom(
  tx: Tx,
  recipient: ConversationId,
  runInputs: SubmissionRecord[],
): Promise<{ retries: number; previous?: string }> {
  const continued = runInputs.map(continuedFailure).find((id) => id !== undefined)
  if (continued === undefined) return { retries: 0 }
  if (!Number.isInteger(continued)) return { retries: 1 }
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
    if (previous) {
      const input = previous.input as WatchdogInput
      return input.cutOffBySleep
        ? { retries: retriesOf(input) }
        : { retries: retriesOf(input) + 1, previous: input.error }
    }
    cursor = page.next
  } while (cursor)
  const continuationOfAnUnknownFailureReportsRatherThanLoops = RETRY_DELAYS_MS.length
  return { retries: continuationOfAnUnknownFailureReportsRatherThanLoops }
}

type Generation = TaskRecord<JsonValue, JsonValue, JsonValue>
const sharedOrderTaskEntryBoundary = (id: Generation['id']) => parseEntryId(Number(id))

type ReceiptsDocState = {
  highWater?: number
  tasks: Record<string, true>
  pending?: Record<string, true>
}

function pruneReceipts(receipts: ReceiptsDocState) {
  if (receipts.highWater === undefined) return
  for (const id of Object.keys(receipts.tasks))
    if (Number(id) <= receipts.highWater) delete receipts.tasks[id]
}

const handled = (receipts: ReceiptsDocState, id: Generation['id']) =>
  receipts.tasks[String(id)] ||
  (id <= (receipts.highWater ?? Infinity) && !receipts.pending?.[String(id)])

function markHandled(receipts: ReceiptsDocState, id: Generation['id']) {
  receipts.tasks[String(id)] = true
  if (receipts.pending) delete receipts.pending[String(id)]
}

function advanceWatermark(receipts: ReceiptsDocState, tasks: readonly Generation[]) {
  for (const task of tasks) {
    receipts.highWater = task.id
    if (task.state.status !== 'terminal' && !receipts.tasks[String(task.id)]) {
      receipts.pending ??= {}
      receipts.pending[String(task.id)] = true
    }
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
  cutOffBySleep?: true
}

export const WAKE_POLL_MS = 60_000
export const SLEEP_CUTS_OFF_WITHIN_MS = 10 * 60_000

export default function watchdog(host: ExtensionHost, wake: Wake = createWake()) {
  const Watchdog = defineTask<
    WatchdogInput,
    { phase: 'wait' } | { phase: 'retry' } | { phase: 'report' },
    null
  >({
    name: 'watchdog.failure',
    version: 1,
    initial: (input) => ({
      phase:
        input.cutOffBySleep || (input.temporary && retriesOf(input) < RETRY_DELAYS_MS.length)
          ? 'wait'
          : 'report',
    }),
    phases: {
      wait: (task, runtime, ctx) => runtime.sleepUntil(task.input.until, { phase: 'retry' }, ctx),
      retry: async (task, runtime, ctx) => {
        const { conversation, failedTask, error } = task.input
        const request = `${RETRY}${failedTask}`
        const child = (await runtime.conversation(conversation, ctx))!
        let retryAlreadySubmitted = false
        let movedOn = false
        await runtime.commit(async (tx) => {
          retryAlreadySubmitted = !!(await tx.submissionByRequest(child.id, request))
          const newest = (
            await tx.scanTasks(
              {
                conversationId: child.id,
                kind: GenerationTask.definition.name,
                order: 'descending',
              },
              1,
            )
          ).items[0]
          movedOn =
            (await tx.doc(LiveDoc, child.id)).run !== undefined ||
            (newest !== undefined && newest.id > failedTask)
        }, ctx)
        if (!retryAlreadySubmitted && !movedOn) {
          const now = runtime.now()
          if (wake.asleep(now, now))
            return runtime.sleepUntil(now + WAKE_POLL_MS, { phase: 'retry' }, ctx)
          await child.submit(
            {
              type: 'input',
              content: `Your previous run stopped with a provider error (${error}). Continue from where you left off; check what you already did and do not redo it.`,
              requestId: request,
              whenBusy: 'followUp',
            },
            ctx,
          )
        }
        await runtime.commit(() => terminal, ctx)
      },
      report: async (task, runtime, ctx) => {
        const { conversation, title, error, step, hint, failedTask, recipient } = task.input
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
        if (recipient === conversation && !task.input.delivery) {
          const own = (await runtime.conversation(conversation, ctx))!
          await own.submit(
            {
              type: 'write',
              requestId: `watchdog-report:${failedTask}`,
              entry: { kind: StandingFailureEntry.kind, data },
            },
            ctx,
          )
        } else {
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
          await host.emit(tx, RunFailed, {
            text: `#${conversation} "${title}" failed: ${error}`,
            owner: recipient === conversation && !task.input.delivery ? 'user' : 'ultimate',
            conversation,
          })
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

  async function detectFaultedDelivery(task: TaskRecord<JsonValue, JsonValue, JsonValue>) {
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (handled(receipts, task.id)) return
      markHandled(receipts, task.id)
      if (task.state.status !== 'terminal' || task.state.outcome.status !== 'faulted') return
      const { message } = task.input as { message: Message }
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const recipient = typeof message.from === 'number' ? message.from : ultimate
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
      if (handled(receipts, task.id)) return
      const info = await details(tx, host.metadata, task)
      const runInputs = submissions.filter(
        (input) =>
          failedInput(input) &&
          input.entry !== undefined &&
          (inputs !== undefined || (input.entry > info.lower && input.entry <= info.upper)),
      )
      markHandled(receipts, task.id)
      const messages = (await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages
      if (
        runInputs.some((input) => {
          const match = /^board:(\d+)$/.exec(input.requestId ?? '')
          return (
            match &&
            messages.some(
              (message) =>
                message.id === Number(match[1]) && message.reply && message.from !== 'user',
            )
          )
        })
      )
        return
      const child = (await tx.conversation(task.conversationId))!
      const ultimate = (await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate
      const owner = child.owner?.conversationId
      const recipient = owner ?? ultimate
      if (recipient === undefined)
        throw new Error('Watchdog needs @ultimate to report a failed run')
      if (task.state.status !== 'terminal' || task.state.outcome.status !== 'failed') return
      const error = task.state.outcome.error.message
      const end = task.endedAt ?? Date.now()
      const providerError =
        (task.state.outcome.error.detail as { reason?: string } | undefined)?.reason ===
        'model_error'
      const cutOffBySleep =
        providerError &&
        wake.asleep(Math.max(task.startedAt ?? end, end - SLEEP_CUTS_OFF_WITHIN_MS), end)
      const recovered = await host.want(Recover)?.recover(tx, child.id, error)
      const { retries, previous } = recovered
        ? { retries: 0, previous: undefined }
        : await continuedFrom(tx, recipient, runInputs)
      const { hint, temporary }: { hint?: string; temporary: boolean } =
        recovered || cutOffBySleep
          ? { temporary: true }
          : (repeatedStall(error, previous) ?? diagnose(error, info.assistant))
      await tx.createTask(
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
          until: recovered ? end : end + retryDelay(retries),
          ...(cutOffBySleep ? { cutOffBySleep: true as const } : {}),
        },
        { conversationId: recipient, ownership: { kind: 'conversation' }, background: true },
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
    const stopWake = wake.start()
    opened.defer(async () => {
      unsubscribe()
      stopWake()
      await recovery
    })
    const { scanned, rechecked } = await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      if (receipts.highWater === undefined) {
        receipts.highWater = 0
        let cursor: Cursor | undefined
        do {
          const page = await tx.scanTasks({}, 500, cursor)
          advanceWatermark(receipts, page.items)
          cursor = page.next
        } while (cursor)
        return { scanned: [], rechecked: [] }
      }
      const found: Generation[] = []
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks({ order: 'descending' }, 500, cursor)
        found.push(...page.items.filter((task) => task.id > receipts.highWater!))
        cursor = (page.items.at(-1)?.id ?? 0) > receipts.highWater ? page.next : undefined
      } while (cursor)
      const due: Generation[] = []
      for (const id of Object.keys(receipts.pending ?? {})) {
        const task = await tx.task(parseTaskId(Number(id)))
        if (task !== undefined && reportable(task)) due.push(task)
      }
      return { scanned: found.toReversed(), rechecked: due }
    }, context)
    for (const task of [...scanned, ...rechecked]) await detect(task)
    await host.harness().commit(async (tx) => {
      const receipts = await tx.doc(Receipts, ROOT_CONVERSATION_ID)
      advanceWatermark(receipts, scanned)
      const pending = receipts.pending
      if (!pending) return
      for (const id of Object.keys(pending)) {
        const task = await tx.task(parseTaskId(Number(id)))
        if (task === undefined || (task.state.status === 'terminal' && !reportable(task)))
          delete pending[id]
      }
    }, context)
  })
  return defineExtension({
    name: 'watchdog',
    tasks: [Watchdog],
    hooks: [
      hook(GenerationTask, {
        async afterResponse(message, api, ctx) {
          if (!isRefusal(message)) return
          const once = `watchdog.left-out:${message.timestamp}`
          if (await api.memo<boolean>(once, ctx)) return
          const id = api.conversationId
          const { entries } = await (await host.harness().conversation(id, ctx))!.context(ctx)
          const edits = leaveOutSinceLastAnswer(entries)
          if (edits.length)
            await host.harness().commit(async (tx) => {
              await tx.appendEntry(id, {
                kind: LeftOutEntry.kind,
                data: { entries: edits.map((edit) => edit.target) },
                edits,
              })
            }, ctx)
          await api.memo(once, true, ctx)
        },
      }),
    ],
  })
}
