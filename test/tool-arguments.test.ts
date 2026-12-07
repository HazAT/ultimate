import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import type { AssistantMessage, AssistantMessageEvent } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../server/harness.ts'
import { guardStream, guardToolArguments, MAX_WHITESPACE_RUN } from '../server/tool-arguments.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

/** A provider stream of one tool call whose arguments arrive as `deltas`, and the signal it was opened with. */
function source(deltas: string[]) {
  const opened: { signal?: AbortSignal } = {}
  const pushed: AssistantMessageEvent[] = []
  const call = fauxToolCall('write', {}, { id: 'call' })
  const message = fauxAssistantMessage([call], { stopReason: 'toolUse' })
  const open = (signal: AbortSignal) => {
    opened.signal = signal
    const stream = createAssistantMessageEventStream()
    const partial: AssistantMessage = { ...message, content: [{ ...call, arguments: {} }] }
    const events: AssistantMessageEvent[] = [
      { type: 'start', partial },
      { type: 'toolcall_start', contentIndex: 0, partial },
      ...deltas.map((delta) => ({
        type: 'toolcall_delta' as const,
        contentIndex: 0,
        delta,
        partial,
      })),
      { type: 'toolcall_end', contentIndex: 0, toolCall: call, partial },
      { type: 'done', reason: 'toolUse', message },
    ]
    for (const event of events) {
      pushed.push(event)
      stream.push(event)
    }
    return stream
  }
  return { open, opened, pushed, message }
}

const model = { api: 'faux', provider: 'faux', id: 'faux-1' }

async function drain(stream: ReturnType<typeof guardStream>) {
  const events: AssistantMessageEvent[] = []
  for await (const event of stream) events.push(event)
  return { events, result: await stream.result() }
}

it('ends a tool call whose arguments gain a long whitespace run with a retryable error', async () => {
  const spaces = ' '.repeat(MAX_WHITESPACE_RUN / 2)
  const fake = source(['{"schedule":"in 30m","} 、】【 retry.', spaces, spaces, spaces, '"}'])
  const { events, result } = await drain(guardStream(fake.open, model))
  expect(events.map((event) => event.type)).toEqual([
    'start',
    'toolcall_start',
    'toolcall_delta',
    'toolcall_delta',
    'toolcall_delta',
    'error',
  ])
  expect(fake.opened.signal?.aborted).toBe(true)
  expect(result.stopReason).toBe('error')
  expect(result.errorMessage).toBe(
    `Aborted degenerate tool-call arguments: write arguments contain more than ${MAX_WHITESPACE_RUN} whitespace characters in a row; you can retry your request`,
  )
  expect(isRetryableAssistantError(result)).toBe(true)
})

it('passes a normal tool call and a large legitimate write through untouched', async () => {
  const file = `export function line() {\n${'  return 1\n'.repeat(20000)}}\n`
  const indented = `${' '.repeat(MAX_WHITESPACE_RUN)}x`
  for (const args of [{ command: 'pnpm test' }, { path: 'big.ts', content: file + indented }]) {
    const json = JSON.stringify(args)
    const deltas = json.match(/[\s\S]{1,7}/g) ?? []
    const fake = source(deltas)
    const { events, result } = await drain(guardStream(fake.open, model))
    expect(events).toEqual(fake.pushed)
    expect(result).toBe(fake.message)
    expect(fake.opened.signal?.aborted).toBe(false)
  }
})

it('settles when the source ends by its result alone', async () => {
  const { message } = source([])
  const stream = guardStream(() => {
    const silent = createAssistantMessageEventStream()
    silent.end(message)
    return silent
  }, model)
  expect(await drain(stream)).toEqual({ events: [], result: message })
})

it('ends with an error when the source fails', async () => {
  const failing = createAssistantMessageEventStream()
  failing[Symbol.asyncIterator] = async function* () {
    yield* []
    throw new Error('socket closed')
  }
  const { events, result } = await drain(guardStream(() => failing, model))
  expect(events.map((event) => event.type)).toEqual(['error'])
  expect(result).toMatchObject({
    stopReason: 'error',
    errorMessage: 'Model stream failed: Error: socket closed',
    provider: 'faux',
    model: 'faux-1',
  })
})

it('ends a stream that goes silent with an error Pi does not retry by itself', async () => {
  // A provider kept connections open without sending anything: calls hung 13 to 65 minutes, then Pi retried them.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  cleanups.push(async () => void vi.useRealTimers())
  const { message } = source([])
  let opened: AbortSignal | undefined
  const stream = guardStream(
    (signal) => {
      opened = signal
      const silent = createAssistantMessageEventStream()
      const partial = { ...message, content: [] }
      silent.push({ type: 'start', partial })
      return silent
    },
    model,
    undefined,
    300_000,
  )
  const drained = drain(stream)
  await vi.advanceTimersByTimeAsync(299_000)
  expect(opened?.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(2_000)
  const { events, result } = await drained
  expect(events.map((event) => event.type)).toEqual(['start', 'error'])
  expect(opened?.aborted).toBe(true)
  expect(result.errorMessage).toBe('Model stream stalled: faux/faux-1 sent nothing for 300 s')
  expect(isRetryableAssistantError(result)).toBe(false)
})

it('finishes a tool-calling turn when the stream goes silent after every block closed, and still fails when one is open', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  cleanups.push(async () => void vi.useRealTimers())
  const editCall = fauxToolCall('edit', { path: 'a.ts' }, { id: 'call-1' })
  const bashCall = fauxToolCall('bash', { command: 'pnpm test' }, { id: 'call-2' })
  const base = fauxAssistantMessage([fauxThinking('Plan.'), editCall, bashCall], {
    stopReason: 'toolUse',
  })

  let completedOpened: AbortSignal | undefined
  const completed = guardStream(
    (signal) => {
      completedOpened = signal
      const stream = createAssistantMessageEventStream()
      const partial: AssistantMessage = {
        ...base,
        content: [
          fauxThinking('Plan.'),
          { ...editCall, arguments: {} },
          { ...bashCall, arguments: {} },
        ],
      }
      stream.push({ type: 'start', partial })
      stream.push({ type: 'thinking_start', contentIndex: 0, partial })
      stream.push({ type: 'thinking_delta', contentIndex: 0, delta: 'Plan.', partial })
      stream.push({ type: 'thinking_end', contentIndex: 0, content: 'Plan.', partial })
      stream.push({ type: 'toolcall_start', contentIndex: 1, partial })
      stream.push({ type: 'toolcall_delta', contentIndex: 1, delta: '{"path":"a.ts"}', partial })
      stream.push({ type: 'toolcall_end', contentIndex: 1, toolCall: editCall, partial })
      stream.push({ type: 'toolcall_start', contentIndex: 2, partial })
      stream.push({
        type: 'toolcall_delta',
        contentIndex: 2,
        delta: '{"command":"pnpm test"}',
        partial,
      })
      stream.push({ type: 'toolcall_end', contentIndex: 2, toolCall: bashCall, partial })
      return stream
    },
    model,
    undefined,
    300_000,
  )
  const completedDrain = drain(completed)
  await vi.advanceTimersByTimeAsync(301_000)
  const finished = await completedDrain
  expect(completedOpened?.aborted).toBe(true)
  expect(finished.events.at(-1)?.type).toBe('done')
  expect(finished.result.stopReason).toBe('toolUse')
  expect(finished.result.content.slice(1)).toEqual([editCall, bashCall])

  // A second tool call still mid-stream at the silence deadline must fail rather than run partial calls.
  let openBlockSignal: AbortSignal | undefined
  const incomplete = guardStream(
    (signal) => {
      openBlockSignal = signal
      const stream = createAssistantMessageEventStream()
      const partial: AssistantMessage = {
        ...base,
        content: [
          { ...editCall, arguments: {} },
          { ...bashCall, arguments: {} },
        ],
      }
      stream.push({ type: 'start', partial })
      stream.push({ type: 'toolcall_start', contentIndex: 0, partial })
      stream.push({ type: 'toolcall_end', contentIndex: 0, toolCall: editCall, partial })
      stream.push({ type: 'toolcall_start', contentIndex: 1, partial })
      stream.push({ type: 'toolcall_delta', contentIndex: 1, delta: '{"command":"pn', partial })
      return stream
    },
    model,
    undefined,
    300_000,
  )
  const incompleteDrain = drain(incomplete)
  await vi.advanceTimersByTimeAsync(301_000)
  const failed = await incompleteDrain
  expect(openBlockSignal?.aborted).toBe(true)
  expect(failed.events.at(-1)?.type).toBe('error')
  expect(failed.result.stopReason).toBe('error')
  expect(failed.result.errorMessage).toBe(
    'Model stream stalled: faux/faux-1 sent nothing for 300 s',
  )

  const proseOnly = guardStream(
    () => {
      const stream = createAssistantMessageEventStream()
      const partial: AssistantMessage = { ...base, content: [fauxText('Half a thought.')] }
      stream.push({ type: 'start', partial })
      stream.push({ type: 'text_start', contentIndex: 0, partial })
      stream.push({ type: 'text_delta', contentIndex: 0, delta: 'Half a thought.', partial })
      stream.push({ type: 'text_end', contentIndex: 0, content: 'Half a thought.', partial })
      return stream
    },
    model,
    undefined,
    300_000,
  )
  const proseDrain = drain(proseOnly)
  await vi.advanceTimersByTimeAsync(301_000)
  expect((await proseDrain).result.stopReason).toBe('error')
})

it('lets the generation retry a degenerate response and answer', async () => {
  const faux = fauxProvider()
  const collection = createModels()
  collection.setProvider(faux.provider)
  const models = guardToolArguments(collection)
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('automation', { schedule: `in 30m${' '.repeat(8000)}` })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Scheduled.'),
  ])
  const storage = new MemoryStorage()
  storage.close = async () => {}
  const settings = { retry: { baseDelayMs: 0 } }
  const harness = await Harness.open(
    storage,
    { models, registry: createRegistry(), settings },
    context,
  )
  cleanups.push(() => harness.close(context))
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'faux-1' } },
  })
  const submitted = await root.submit({ type: 'input', content: 'Schedule it.' }, context)
  expect((await submitted.wait(context)).status).toBe('done')
  const answers = (await root.context(context)).entries.flatMap((entry) =>
    entry.kind === 'pi.assistant' ? (entry.model as AssistantMessage[]) : [],
  )
  expect(answers.map(({ stopReason, errorMessage }) => ({ stopReason, errorMessage }))).toEqual([
    {
      stopReason: 'error',
      errorMessage: expect.stringContaining('Aborted degenerate tool-call arguments: automation'),
    },
    { stopReason: 'stop', errorMessage: undefined },
  ])
  expect(faux.state.callCount).toBe(2)
})

it('stores when each thinking block started and how long it took', async () => {
  const faux = fauxProvider()
  const collection = createModels()
  collection.setProvider(faux.provider)
  faux.setResponses([fauxAssistantMessage([fauxThinking('Weighing it.'), fauxText('Done.')])])
  const storage = new MemoryStorage()
  storage.close = async () => {}
  const harness = await Harness.open(
    storage,
    { models: guardToolArguments(collection), registry: createRegistry() },
    context,
  )
  cleanups.push(() => harness.close(context))
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'faux-1' } },
  })
  const submitted = await root.submit({ type: 'input', content: 'Think.' }, context)
  expect((await submitted.wait(context)).status).toBe('done')
  const [answer] = (await root.context(context)).entries.flatMap((entry) =>
    entry.kind === 'pi.assistant' ? (entry.model as AssistantMessage[]) : [],
  )
  expect(answer.content[0]).toEqual({
    type: 'thinking',
    thinking: 'Weighing it.',
    startedAt: expect.any(Number),
    durationMs: expect.any(Number),
  })
  expect(answer.content[1]).toEqual({ type: 'text', text: 'Done.' })
})
