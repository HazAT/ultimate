import { parseConversationId } from '../../lib/ids.shared.ts'
import type { ConversationId, Cursor, SubmissionId } from '@earendil-works/pi-durable'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { activeTasks } from '../../lib/active-tasks.ts'
import { onCommit } from '../../lib/commits.ts'
import {
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { implementAction } from '../../lib/actions.ts'
import { rebuiltOnOpen, inProcess, settled } from '../../lib/errors.shared.ts'
import { deadline } from '../../lib/timers.shared.ts'
import type { Cancel } from '../../lib/timers.shared.ts'
import { rateLimited } from '../../lib/rate-limit.ts'
import { Standing } from '../subagents/api.ts'
import { LimitsApi } from '../limits/api.ts'
import { PauseApi } from './api.ts'
import { formatDuration } from '../../lib/format.shared.ts'
import { autoPlayAt, autoPlayMinutes, defaultAutoPlayMinutes } from './autoplay.shared.ts'
import { AutoPlayAction, PauseAction, PauseDoc, PlayAction, StateAction } from './refs.ts'
import type {
  AutoPlayed,
  HeldNote,
  PauseDocState,
  PauseNote,
  PauseState,
  RateLimit,
} from './refs.ts'
import { checkpointEvery } from '../../shared/checkpoint.ts'

const State = defineDoc<PauseDocState>({
  kind: PauseDoc.kind,
  checkpointWhen: checkpointEvery(100),
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({ paused: false }),
})
export const docs = [State]

type Host = Pick<
  ExtensionHost,
  'harness' | 'hold' | 'release' | 'resource' | 'onOpen' | 'implement' | 'want' | 'conversations'
>

const sharedPauseFlag = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('pause.flag', () => ({ paused: false }))

function holdRetryDuringPublication(host: Host) {
  sharedPauseFlag(host).paused = true
  host.hold('pause')
}

const read = async (host: Host) =>
  (await host.harness().snapshot(State, ROOT_CONVERSATION_ID, context)) ?? { paused: false }

function serializePause<T>(
  host: Pick<ExtensionHost, 'resource'>,
  work: () => Promise<T>,
): Promise<T> {
  const queue = host.resource('pause.queue', () => ({
    chain: Promise.resolve() as Promise<unknown>,
  }))
  const next = queue.chain.then(work)
  queue.chain = settled(next)
  return next
}

async function state(host: Host): Promise<PauseState> {
  const doc = await read(host)
  const minutes = autoPlayMinutes(doc)
  const at = autoPlayAt(doc)
  return {
    paused: doc.paused,
    ...(doc.since === undefined ? {} : { since: doc.since }),
    ...(doc.limit === undefined ? {} : { limit: doc.limit }),
    ...(minutes === undefined ? {} : { autoPlay: minutes }),
    ...(at === undefined ? {} : { autoPlayAt: at }),
    ...(at !== undefined && doc.nextPlay?.window ? { autoPlayWindow: doc.nextPlay.window } : {}),
    running: await activeTasks(host.harness(), host.conversations()),
  }
}

async function playAfterReset(host: Host, limit: RateLimit, now: number) {
  const reading = await host
    .want(LimitsApi)
    ?.reading(limit.provider)
    .catch((error: unknown) => {
      console.error('pause: could not read the reset time; using the retry delay:', error)
      return undefined
    })
  if (!reading || reading.at > now || now - reading.at > 5 * 60_000) return undefined
  const windows = reading.windows.flatMap((window) => {
    const family = /^seven_day_(opus|sonnet)$/.exec(window.name)?.[1]
    if (limit.provider === 'claude-code' && family && !limit.model.includes(family)) return []
    const at = window.resetsAt
    return at !== undefined && at > now && (window.limited || window.used >= 99)
      ? [{ window: window.name, at, limited: window.limited === true }]
      : []
  })
  const reset = windows.toSorted((a, b) => Number(b.limited) - Number(a.limited) || b.at - a.at)[0]
  return reset ? { at: reset.at + 60_000, window: reset.window } : undefined
}

function backoffStep(doc: PauseDocState, provider: string) {
  return doc.backoff && Object.hasOwn(doc.backoff, provider) ? doc.backoff[provider] : undefined
}

function fallbackPlayAt(doc: PauseDocState, since: number, provider: string) {
  const base = autoPlayMinutes(doc) ?? defaultAutoPlayMinutes
  const minutes = Math.min(Math.max(base, 240), base * 2 ** (backoffStep(doc, provider) ?? 0))
  return since + minutes * 60_000
}

async function clearBackoff(host: Host, provider: string) {
  if (backoffStep(await read(host), provider) === undefined) return
  await serializePause(host, () =>
    host.harness().commit(async (tx) => {
      const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
      if (doc.backoff && doc.limit?.provider !== provider) delete doc.backoff[provider]
    }, context),
  )
}

async function holdAndRecordPause(host: Host, limit?: RateLimit) {
  const harness = host.harness()
  host.hold('pause')
  sharedPauseFlag(host).paused = true
  const since = Date.now()
  const reset = limit && (await playAfterReset(host, limit, since))
  await harness.commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    if (doc.paused) {
      if (limit && !doc.limit) doc.limit = limit
      const userPressedPause = !limit
      if (userPressedPause) doc.manual = true
      return
    }
    const runs: NonNullable<PauseDocState['runs']> = {}
    const statusesWithRetryBackoff = ['pending', 'running', 'waiting', 'sleeping'] as const
    for (const status of statusesWithRetryBackoff) {
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks({ kind: 'pi.generation', status }, 100, cursor)
        for (const task of page.items) {
          const run = (await tx.doc(LiveDoc, task.conversationId)).run
          if (run?.taskId === task.id)
            runs[task.conversationId] = { task: task.id, input: run.inputs[0] }
        }
        cursor = page.next
      } while (cursor)
    }
    if (limit) {
      const { provider } = limit
      if (!reset) {
        const step = (backoffStep(doc, provider) ?? -1) + 1
        doc.backoff = { ...doc.backoff, [provider]: step }
      }
      doc.nextPlay = reset ?? { at: fallbackPlayAt(doc, since, provider) }
    }
    Object.assign(doc, { paused: true, since, runs, ...(limit ? { limit } : { manual: true }) })
  }, context)
  rearmAutoPlay(host, await read(host))
}

async function pause(host: Host) {
  await holdAndRecordPause(host)
  return state(host)
}

const MAX_TIMER_MS = 2 ** 31 - 1

const outsideSchedulerTimer = (host: Pick<ExtensionHost, 'resource'>) =>
  host.resource('pause.autoplay', () => ({ cancel: undefined as Cancel | undefined }))

function rearmAutoPlay(host: Host, doc: PauseDocState) {
  const slot = outsideSchedulerTimer(host)
  slot.cancel?.()
  slot.cancel = undefined
  const at = autoPlayAt(doc)
  if (at === undefined) return
  slot.cancel = deadline(
    Math.min(MAX_TIMER_MS, Math.max(0, at - Date.now())),
    () => {
      const now = Date.now()
      if (now < at) return rearmAutoPlay(host, doc)
      rebuiltOnOpen(
        'open re-arms auto-play from the persisted pause deadline',
        autoPlay(host, now).catch((error: unknown) => {
          console.error('pause: playing by itself failed:', error)
        }),
      )
    },
    { unref: true },
  )
}

export async function autoPlay(host: Host, now = Date.now()) {
  return serializePause(host, async () => {
    const doc = await read(host)
    const at = autoPlayAt(doc)
    if (at === undefined || now < at) return false
    const data: AutoPlayed = { since: doc.since!, at: now }
    const autoPlayOncePerPause = `pause.autoplay:${data.since}`
    const harness = host.harness()
    const ultimate = (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
    if (ultimate !== undefined)
      await (
        await harness.conversation(ultimate, context)
      )?.submit(
        {
          type: 'write',
          requestId: autoPlayOncePerPause,
          entry: {
            kind: 'pause.autoplay',
            data,
            model: [
              {
                role: 'user',
                content: `Ultimate played by itself ${formatDuration(now - data.since)} after the rate limit paused it.`,
                timestamp: now,
              },
            ],
          },
        },
        context,
      )
    await noteRunsThenRelease(host, true)
    return true
  })
}

async function setAutoPlay(host: Host, minutes: unknown) {
  if (
    minutes !== null &&
    (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440)
  )
    throw new Error('minutes must be a whole number from 1 to 1440, or null to turn it off')
  await host.harness().commit(async (tx) => {
    const doc = await tx.doc(State, ROOT_CONVERSATION_ID)
    doc.autoPlay = minutes ?? false
    if (doc.limit && !doc.manual && doc.since !== undefined && !doc.nextPlay?.window)
      doc.nextPlay = { at: fallbackPlayAt(doc, doc.since, doc.limit.provider) }
  }, context)
  rearmAutoPlay(host, await read(host))
  return state(host)
}

async function holdRetryOrRelease(host: Host, limit: RateLimit) {
  try {
    await holdAndRecordPause(host, limit)
  } catch (error) {
    const { paused } = await read(host)
    sharedPauseFlag(host).paused = paused
    if (!paused) host.release('pause')
    throw error
  }
  await writePauseLimitOnce(host, await read(host))
  await writeHeldRunOnce(host, limit)
}

async function writeHeldRunOnce(host: Host, limit: RateLimit) {
  const harness = host.harness()
  const child = limit.conversationId
  const parent = await harness.commit(
    async (tx) => (await tx.conversation(child))?.owner?.conversationId,
    context,
  )
  const input = (await harness.snapshot(LiveDoc, child, context))?.run?.inputs[0]
  if (parent === undefined || input === undefined) return
  if (!(await harness.snapshot(LiveDoc, parent, context))?.run) return
  const data: HeldNote = { child, provider: limit.provider, model: limit.model, at: limit.at }
  await (
    await harness.conversation(parent, context)
  )?.submit(
    {
      type: 'write',
      requestId: `pause.held:${child}:${input}`,
      entry: { kind: 'pause.held', data },
    },
    context,
  )
}

async function writePauseLimitOnce(host: Host, doc: PauseDocState) {
  const harness = host.harness()
  const ultimate = (await harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate
  if (!doc.paused || !doc.limit || ultimate === undefined) return
  await (
    await harness.conversation(ultimate, context)
  )?.submit(
    {
      type: 'write',
      requestId: `pause.limit:${doc.since}`,
      entry: { kind: 'pause.limit', data: doc.limit },
    },
    context,
  )
}

async function recordedRunOutcome(
  host: Host,
  id: ConversationId,
  recorded: { task: number; input?: number },
) {
  const harness = host.harness()
  const run = (await harness.snapshot(LiveDoc, id, context))?.run
  if (
    run &&
    (run.taskId === recorded.task ||
      (recorded.input !== undefined && run.inputs[0] === recorded.input))
  )
    return 'continued'
  if (recorded.input === undefined) return undefined
  const recordedInputOutcome = await (
    await harness.submission(recorded.input as SubmissionId, context)
  )?.status(context)
  return recordedInputOutcome?.status === 'done' ? 'finished' : undefined
}

async function noteRunsThenRelease(host: Host, auto = false) {
  const harness = host.harness()
  const doc = await read(host)
  if (doc.paused && doc.since !== undefined) {
    const until = Date.now()
    const span = `${formatDuration(until - doc.since)}${doc.limit ? ` (${doc.limit.provider} rate limited ${doc.limit.model})` : ''}`
    for (const [key, recorded] of Object.entries(doc.runs ?? {})) {
      const id = parseConversationId(Number(key))
      const how = await recordedRunOutcome(host, id, recorded)
      if (!how) continue
      const note: PauseNote = {
        since: doc.since,
        until,
        ...(how === 'finished' && { finished: true }),
        ...(auto && { auto: true }),
      }
      const content =
        how === 'finished'
          ? `Paused for ${span} after this run's last answer.`
          : `Paused for ${span}; the run continued after ${auto ? 'Ultimate played by itself' : 'Play'}.`
      const conversation = await harness.conversation(id, context)
      const noteOncePerPause = `pause.note:${note.since}`
      await conversation?.submit(
        {
          type: 'write',
          requestId: noteOncePerPause,
          entry: {
            kind: 'pause.note',
            data: note,
            model: [{ role: 'user', content, timestamp: note.until }],
          },
        },
        context,
      )
    }
  }
  await harness.commit(async (tx) => {
    const current = await tx.doc(State, ROOT_CONVERSATION_ID)
    current.paused = false
    delete current.since
    delete current.runs
    delete current.limit
    delete current.manual
    delete current.nextPlay
  }, context)
  rearmAutoPlay(host, await read(host))
  sharedPauseFlag(host).paused = false
  host.release('pause')
  return state(host)
}

export default function pauseExtension(host: Host) {
  host.implement(PauseApi, { paused: () => sharedPauseFlag(host).paused })
  host.want(LimitsApi)
  host.onOpen(async (opened) => {
    opened.defer(() => outsideSchedulerTimer(host).cancel?.())
    await serializePause(host, async () => {
      const doc = await read(host)
      sharedPauseFlag(host).paused = doc.paused
      if (!doc.paused) return
      host.hold('pause')
      rearmAutoPlay(host, doc)
      await writePauseLimitOnce(host, doc)
    })
    const unsubscribe = onCommit(host.harness(), (publication) => {
      const generationsSleepingBeforeRetry = new Set(
        publication.changes.flatMap((change) =>
          change.type === 'task' &&
          change.value.kind === 'pi.generation' &&
          change.value.state.status === 'sleeping'
            ? [change.value.conversationId]
            : [],
        ),
      )
      for (const change of publication.changes) {
        const message = change.type === 'entry' ? change.value.model?.[0] : undefined
        if (
          change.type !== 'entry' ||
          !generationsSleepingBeforeRetry.has(change.value.conversationId) ||
          message?.role !== 'assistant' ||
          message.stopReason !== 'error' ||
          !rateLimited(message.errorMessage ?? '')
        )
          continue
        const limit: RateLimit = {
          provider: message.provider,
          model: message.model,
          error: message.errorMessage!,
          at: message.timestamp,
          conversationId: change.value.conversationId,
        }
        holdRetryDuringPublication(host)
        inProcess(
          'the rate-limit hold controls generation retries in this process',
          serializePause(host, () => holdRetryOrRelease(host, limit)).catch((error: unknown) => {
            console.error('pause: pausing for a rate limit failed:', error)
          }),
        )
      }
    })
    opened.defer(unsubscribe)
  })
  return defineExtension({
    name: 'pause',
    hooks: [
      hook(GenerationTask, {
        async afterResponse(message) {
          if (!['stop', 'toolUse', 'length'].includes(message.stopReason)) return
          await clearBackoff(host, message.provider).catch((error: unknown) => {
            console.error('pause: clearing the retry delay failed:', error)
          })
        },
      }),
    ],
  })
}

export const actions = {
  state: implementAction(StateAction, (_args, { host }) => state(host)),
  pause: implementAction(PauseAction, (_args, { host }) => serializePause(host, () => pause(host))),
  play: implementAction(PlayAction, (_args, { host }) =>
    serializePause(host, () => noteRunsThenRelease(host)),
  ),
  autoPlay: implementAction(AutoPlayAction, (args, { host }) =>
    serializePause(host, () => setAutoPlay(host, (args as { minutes?: unknown } | null)?.minutes)),
  ),
}
