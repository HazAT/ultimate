import type {
  ConversationId,
  EntryId,
  EntryRecord,
  Task,
  ToolExecutionApi,
} from '@earendil-works/pi-durable'
import { apis, openers, until, createTestExtensionHost } from '../../../test/helpers.ts'
import { BACKGROUND_CONTEXT as context, awaitWithContext } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { obj } from '@earendil-works/pi-schema'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  configure,
  createRegistry,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  Harness,
  LiveDoc,
  MemoryStorage,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import watchdog, { diagnose, OFFLINE_LIMIT_MS, RETRY_DELAYS_MS, WAKE_POLL_MS } from '../server.ts'
import { createWake, SETTLE_MS, TICK_MS } from '../wake.ts'
import { WatchdogApi } from '../api.ts'
import { Messages } from '../../messages/api.ts'
import { Standing, Subagents } from '../../subagents/api.ts'
import { Roots, Tally } from '../../lineage/api.ts'
import subagents from '../../subagents/server.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'
import { concludedIn } from '../../conversations/projection.ts'
import { Metadata } from '../../../server/metadata.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})
const error = (text = 'invalid model configuration') =>
  fauxAssistantMessage('', { stopReason: 'error', errorMessage: text })
const overloaded = 'Our servers are currently overloaded. Please try again later.'
const rateHint =
  'Still rate limited after Pi’s retries; once the limit resets (or the agent has another model), resume this conversation with a message'
const model = { provider: 'faux', modelId: 'faux-1' }
const Anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'watchdog-test.anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: (_task, runtime, ctx) =>
      runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        ctx,
      ),
  },
  abort: (_task, runtime, ctx) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
})
async function fixture(
  respond?: FauxResponseFactory,
  install = true,
  effectGate?: {
    phase: 'retry' | 'report'
    entered: boolean
    promise: Promise<void>
    before?: boolean
  },
) {
  let now = 1_000_000
  const registry = createRegistry()
  const models = createModels()
  const faux = fauxProvider()
  models.setProvider(faux.provider)
  const route: FauxResponseFactory = (...args) => {
    faux.appendResponses([route])
    return respond?.(...args) ?? fauxAssistantMessage('ok')
  }
  faux.setResponses([route])
  const storage = new MemoryStorage()
  storage.close = async () => {}
  const options = { models, registry, now: () => now, settings: { retry: { maxRetries: 0 } } }
  let harness = await Harness.open(storage, options, context)
  const root = await harness.root(context, { agent: { model } })
  const lifecycle = openers()
  const notices: string[] = []
  const services = apis()
  services.provided.set('conversations', { concludedIn })
  services.provided.set('workspaces', { doc: Workspaces, get: async () => undefined })
  const host = createTestExtensionHost({
    ...services,
    harness: () => harness,
    metadata: Metadata,
    notice: (text: string) => notices.push(text),
    onOpen: lifecycle.onOpen,
    scanSubmissions: (...args: Parameters<MemoryStorage['scanSubmissions']>) =>
      storage.scanSubmissions(...args),
  })
  const subagentsHost = {
    ...host,
    onOpen: () => {},
    onClose: () => {},
  } as unknown as Parameters<typeof subagents>[0]
  const backendForStop = subagents(subagentsHost)
  let tick = () => {}
  let reachable = true
  let probeAnswer: Promise<void> | undefined
  const probed: string[] = []
  const wake = createWake({
    now: () => now,
    resolve: async (name) => {
      probed.push(name)
      await probeAnswer
      if (!reachable) throw new Error(`getaddrinfo ENOTFOUND ${name}`)
    },
    every: (next) => {
      tick = next
      return () => {}
    },
  })
  const original = watchdog(host, wake)
  const backend = {
    ...original,
    tasks: original.tasks!.map((registered) => {
      if (!effectGate) return registered
      const task = registered as Task<
        null,
        { phase: 'wait' } | { phase: 'retry' } | { phase: 'report' },
        null,
        object
      >
      const phase = effectGate.phase
      const runPhase = task.definition.phases[phase] as typeof task.definition.phases.retry
      return {
        definition: {
          ...task.definition,
          phases: {
            ...task.definition.phases,
            [phase]: async (
              ...[record, runtime, ctx]: Parameters<typeof task.definition.phases.retry>
            ) =>
              runPhase(
                record,
                {
                  ...runtime,
                  conversation: async (...args) => {
                    const handle = (await runtime.conversation(...args))!
                    return new Proxy(handle, {
                      get(target, key) {
                        if (key !== 'submit') return Reflect.get(target, key)
                        return async (...input: Parameters<typeof handle.submit>) => {
                          const pause = async () => {
                            if (!effectGate.entered) {
                              effectGate.entered = true
                              await awaitWithContext(effectGate.promise, ctx)
                            }
                          }
                          if (effectGate.before) await pause()
                          const receipt = await handle.submit(...input)
                          if (!effectGate.before) await pause()
                          return receipt
                        }
                      },
                    })
                  },
                },
                ctx,
              ),
          },
        },
      }
    }),
  }
  const hold = Promise.withResolvers<void>()
  let entered = false
  registry.install(
    defineExtension({
      name: 'test',
      tasks: [Anchor],
      tools: [
        defineTool({
          name: 'hold',
          description: 'Hold a run',
          parameters: obj({}),
          execute: async (_args, _api, ctx) => {
            entered = true
            await awaitWithContext(hold.promise, ctx)
            return { output: [{ type: 'text', text: 'released' }] }
          },
        }),
      ],
    }),
  )
  if (install) registry.install(backend)
  async function conversation(title: string, owner?: ConversationId) {
    return harness.commit(async (tx) => {
      const anchor =
        owner === undefined
          ? undefined
          : await tx.createTask(Anchor, null, {
              conversationId: owner,
              ownership: { kind: 'conversation' },
            })
      const child = await tx.createConversation({
        ownership: anchor === undefined ? { kind: 'ownerless' } : { kind: 'task', taskId: anchor },
      })
      await configure(tx, child.id, { model })
      Object.assign(await tx.doc(Metadata, child.id), { title })
      if (owner !== undefined)
        (await tx.doc(Subagents, owner)).agents[String(child.id)] = {
          conversationId: child.id,
          agent: 'scout',
          background: true,
        }
      return child.id
    }, context)
  }
  const ultimate = await conversation('@ultimate')
  await harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ultimate
  }, context)
  async function open() {
    await lifecycle.open()
    harness.resume()
  }
  async function close() {
    await lifecycle.close()
    await harness.close(context)
  }
  if (install) await open()
  cleanups.push(close)
  const entries = async (id = ultimate, kind = 'watchdog.failure'): Promise<EntryRecord[]> =>
    (
      await harness.commit(
        (tx) => tx.scanEntries({ conversationId: id, order: 'ascending' }, 500),
        context,
      )
    ).items.filter((entry) => entry.kind === kind)
  const tasks = async () =>
    (await harness.commit((tx) => tx.scanTasks({ kind: 'watchdog.failure' }, 500), context)).items
  const submit = async (id: ConversationId, content: string, requestId?: string) =>
    (await harness.conversation(id, context))!.submit(
      { type: 'input', content, ...(requestId ? { requestId } : {}) },
      context,
    )
  return {
    get harness() {
      return harness
    },
    root,
    registry,
    host,
    failures: (since: number) => services.need(WatchdogApi).failures(since),
    ultimate,
    notices,
    conversation,
    entries,
    tasks,
    submit,
    held: () => entered,
    release: hold.resolve,
    stop: async (id: ConversationId, parent: ConversationId) => {
      const tool = backendForStop.tools!.find((candidate) => candidate.name === 'subagent')!
      const memos = new Map<string, unknown>()
      return tool.execute(
        { action: 'stop', id },
        {
          conversationId: parent,
          callId: 'stop-test',
          snapshot: harness.snapshot.bind(harness),
          commit: harness.commit.bind(harness),
          waitForTask: harness.waitForTask.bind(harness),
          details: async () => {},
          memo: async (key: string, value: unknown) => {
            if (value === context) return memos.get(key)
            if (!memos.has(key)) memos.set(key, value)
            return memos.get(key)
          },
        } as unknown as ToolExecutionApi,
        context,
      )
    },
    open,
    install: async () => {
      registry.install(backend)
      await open()
    },
    detach: lifecycle.close,
    reopen: async () => {
      await close()
      harness = await Harness.open(storage, options, context)
      await open()
    },
    crash: async () => {
      await lifecycle.close()
      harness = await Harness.open(storage, options, context)
      await open()
    },
    /** Time passes while the host is awake: the wake ticker keeps ticking. */
    advance: (ms: number) => {
      const end = now + ms
      while (now < end) {
        now = Math.min(end, now + TICK_MS)
        tick()
      }
      harness.resume()
    },
    /** The host is suspended for `ms`: on resume, due timers fire before the wake ticker catches up. */
    suspend: (ms: number) => {
      now += ms
      harness.resume()
    },
    /** The wake ticker's first tick after a suspension. */
    tick: () => tick(),
    offline: (down = true) => {
      reachable = !down
    },
    probed,
    holdProbe: () => {
      const answer = Promise.withResolvers<void>()
      probeAnswer = answer.promise
      return answer.resolve
    },
    now: () => now,
    sleeping: async () => {
      await until(async () => (await tasks()).some((task) => task.state.status === 'sleeping'))
      return (await tasks()).find((task) => task.state.status === 'sleeping')!
    },
  }
}
const inputText = (transcript: Parameters<FauxResponseFactory>[0]) => {
  const message = transcript.messages.findLast((candidate) => candidate.role === 'user')
  return typeof message?.content === 'string' ? message.content : ''
}

it('reports a branch failure once, with its title, error and last tool step; replay sends no duplicate', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const branch = await f.conversation('Fix the build')
  await f.harness.commit(async (tx) => {
    await tx.appendEntry(branch, {
      kind: 'pi.assistant',
      model: [
        fauxAssistantMessage([fauxToolCall('read', { path: 'README.md' })], {
          stopReason: 'toolUse',
        }),
      ],
    })
  }, context)
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toEqual({
    conversation: branch,
    title: 'Fix the build',
    error: 'invalid model configuration',
    step: 'read',
    retried: false,
  })
  await f.reopen()
  await f.open()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
  expect(await f.tasks()).toHaveLength(1)
  expect(f.notices).toEqual([])
  expect(await f.failures(0)).toEqual([
    {
      conversation: branch,
      title: 'Fix the build',
      error: 'invalid model configuration',
      step: 'read',
      retried: false,
      at: 1_000_000,
    },
  ])
  expect(await f.failures(1_000_001)).toEqual([])
})

it('routes an owned child failure only to its parent', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const parent = await f.conversation('Coordinator')
  const child = await f.conversation('Scout', parent)
  await (await f.submit(child, 'fail')).wait(context)
  await until(async () => (await f.entries(parent)).length === 1)
  expect(await f.entries()).toHaveLength(0)
  expect(await f.entries(parent, 'subagents.report')).toHaveLength(0)
})

it('routes a failure owned by a tally, such as a scheduled run, to @ultimate', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const tally = await f.conversation('Project')
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Roots, ROOT_CONVERSATION_ID)).roots.push(tally)
    ;(await tx.doc(Tally, tally)).since = 1 as EntryId
  }, context)
  const run = await f.conversation('Chief of staff: planning', tally)
  await (await f.submit(run, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    conversation: run,
    title: 'Chief of staff: planning',
  })
  expect(await f.entries(tally)).toHaveLength(0)
  await f.harness.waitForIdle(context)
  expect((await f.tasks()).map((task) => task.state.status)).not.toContain('faulted')
})

it('reports a run that a crash interrupted at once, without a retry', async () => {
  let answering = false
  const f = await fixture((transcript) => {
    if (inputText(transcript) !== 'answer slowly') return fauxAssistantMessage('ok')
    answering = true
    return new Promise(() => {})
  })
  const branch = await f.conversation('Long task')
  await f.submit(branch, 'answer slowly')
  await until(() => answering)
  await f.crash()
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toEqual({
    conversation: branch,
    title: 'Long task',
    error: 'The host stopped while the model was answering, on attempt 1',
    step: 'model request',
    retried: false,
  })
  await f.harness.waitForIdle(context)
  const [task] = await f.tasks()
  expect(task.state.status).toBe('terminal')
  expect(task.input).toMatchObject({ temporary: false })
})

it('ignores user Stop', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'hold'
      ? fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
      : fauxAssistantMessage('ok'),
  )
  const branch = await f.conversation('Stop me')
  const submitted = await f.submit(branch, 'hold')
  await until(async () => f.held())
  const run = (await f.harness.snapshot(LiveDoc, branch, context))!.run!
  await f.harness.abortTask(run.taskId, context)
  expect(await submitted.wait(context)).toMatchObject({ status: 'unanswered', reason: 'aborted' })
  f.release()
  await f.detach()
  expect(await f.tasks()).toHaveLength(0)
  expect(await f.entries()).toHaveLength(0)
})

it.each([false, true])(
  'subagent Stop cancels a delayed watchdog retry across reopen: %s',
  async (reopen) => {
    const seen: string[] = []
    const f = await fixture((transcript) => {
      const text = inputText(transcript)
      seen.push(text)
      return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
    })
    const parent = await f.conversation('Coordinator')
    const child = await f.conversation('Scout', parent)
    await (await f.submit(child, 'fail')).wait(context)
    await f.sleeping()
    if (reopen) await f.reopen()
    await f.stop(child, parent)
    await f.reopen()
    f.advance(60_000)
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    expect(seen).toEqual(['fail'])
    expect(await f.entries(parent)).toHaveLength(0)
    expect(
      (await f.host.scanSubmissions({ conversationId: child }, 100, undefined, context)).items.some(
        (input) => input.requestId?.startsWith('watchdog-retry:'),
      ),
    ).toBe(false)
  },
)

it.each(['queued', 'running'] as const)(
  'subagent Stop cancels a %s watchdog continuation',
  async (state) => {
    const barrier = Promise.withResolvers<void>()
    const admission = {
      phase: 'retry' as const,
      entered: false,
      promise: barrier.promise,
      before: true,
    }
    const f = await fixture(
      (transcript) => {
        const text = inputText(transcript)
        if (text === 'fail') return error(overloaded)
        return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
      },
      true,
      state === 'queued' ? admission : undefined,
    )
    const parent = await f.conversation('Coordinator')
    const child = await f.conversation('Scout', parent)
    await (await f.submit(child, 'fail')).wait(context)
    await f.sleeping()
    f.advance(60_000)
    if (state === 'queued') {
      await until(async () => admission.entered)
      await f.submit(child, 'hold')
      await until(async () => f.held())
      barrier.resolve()
    }
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    await until(async () =>
      (await f.host.scanSubmissions({ conversationId: child }, 100, undefined, context)).items.some(
        (input) => input.requestId?.startsWith('watchdog-retry:'),
      ),
    )
    await f.stop(child, parent)
    f.release()
    const inputs = (
      await f.host.scanSubmissions({ conversationId: child }, 100, undefined, context)
    ).items
    expect(inputs.find((input) => input.requestId?.startsWith('watchdog-retry:'))).toMatchObject({
      status: 'unanswered',
      reason: 'aborted',
    })
    expect((await f.harness.snapshot(LiveDoc, child, context))?.run).toBeUndefined()
    expect(await f.entries(parent)).toHaveLength(0)
  },
)

it('waits 60 s, then continues once, and a reopen repeats nothing', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    if (text === 'fail' || text.startsWith('Your previous run')) {
      seen.push(text)
      return text === 'fail'
        ? error(
            'Incomplete Claude Code upstream response (status unknown, capture incomplete, relay failure Error)',
          )
        : fauxAssistantMessage('recovered')
    }
    return fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Provider blip')
  await (await f.submit(branch, 'fail')).wait(context)
  const sleeping = await f.sleeping()
  expect(sleeping.state).toMatchObject({ status: 'sleeping', until: 1_060_000 })
  f.advance(59_999)
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  await f.reopen()
  f.advance(1)
  await until(async () => seen.length === 2)
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(0)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(seen).toHaveLength(2)
})

it('backs off over four continuations, then reports once after all of them', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    if (text !== 'fail' && !text.startsWith('Your previous run')) return fauxAssistantMessage('ok')
    seen.push(text)
    return error('Claude Code stream timed out')
  })
  const branch = await f.conversation('Outage')
  await (await f.submit(branch, 'fail')).wait(context)
  for (const [attempt, delay] of RETRY_DELAYS_MS.entries()) {
    const sleeping = await f.sleeping()
    const { until: wakeAt } = sleeping.state as { until: number }
    f.advance(delay - 1)
    await f.harness.waitForIdle(context)
    expect(seen).toHaveLength(attempt + 1)
    expect(wakeAt).toBe(f.now() + 1)
    f.advance(1)
    await until(async () => seen.length === attempt + 2)
    await f.harness.waitForIdle(context)
    if (attempt === 1) await f.reopen()
  }
  await until(async () => (await f.entries()).length === 1)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect((await f.entries())[0].data).toMatchObject({ retried: true, retries: 4 })
  expect(seen).toHaveLength(5)
  const requests = (
    await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
  ).items.flatMap((input) =>
    input.requestId?.startsWith('watchdog-retry:') ? [input.requestId] : [],
  )
  expect(new Set(requests).size).toBe(4)
})

it.each(['sent nothing', 'sent no first event'])(
  'reports after the continuation stalls the same way (%s), naming the stall and the model',
  async (wording) => {
    const stall = `Model stream stalled: anthropic/claude-opus-5-5 ${wording} for 300 s`
    const seen: string[] = []
    const f = await fixture((transcript) => {
      const text = inputText(transcript)
      if (text !== 'fail' && !text.startsWith('Your previous run'))
        return fauxAssistantMessage('ok')
      seen.push(text)
      return error(stall)
    })
    const branch = await f.conversation('Silent model')
    await (await f.submit(branch, 'fail')).wait(context)
    await f.sleeping()
    f.advance(RETRY_DELAYS_MS[0])
    await until(async () => (await f.entries()).length === 1)
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    expect(seen).toHaveLength(2)
    expect((await f.entries())[0].data).toMatchObject({
      conversation: branch,
      error: stall,
      retried: true,
      hint: expect.stringMatching(
        new RegExp(
          `^anthropic/claude-opus-5-5 stalled twice in a row \\(${wording} for 300 s\\).*not a login problem`,
        ),
      ),
    })
  },
)

it('drops a pending continuation once the conversation ran again, even if that run failed too', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' || text === 'again' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Moved on')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  await (await f.submit(branch, 'again')).wait(context)
  // Both failures sleep until the same minute: only the newer one continues.
  await until(async () => (await f.tasks()).length === 2)
  f.advance(60_000)
  await until(async () => seen.length === 3)
  await f.harness.waitForIdle(context)
  expect(seen.slice(0, 2)).toEqual(['fail', 'again'])
  expect(seen[2]).toContain('Your previous run stopped with a provider error')
  const continuations = (
    await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
  ).items.filter((input) => input.requestId?.startsWith('watchdog-retry:'))
  expect(continuations).toHaveLength(1)
})

it.each(['retry', 'report'] as const)(
  'deduplicates %s after a crash between submit and its checkpoint',
  async (phase) => {
    const barrier = Promise.withResolvers<void>()
    const held = { phase, entered: false, promise: barrier.promise }
    const f = await fixture(
      (transcript) => {
        const text = inputText(transcript)
        if (phase === 'retry')
          return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
        return text === 'fail' ? error('invalid model configuration') : fauxAssistantMessage('ok')
      },
      true,
      held,
    )
    const branch = await f.conversation('Crash gap')
    await (await f.submit(branch, 'fail')).wait(context)
    if (phase === 'retry') {
      await f.sleeping()
      f.advance(60_000)
    }
    await until(async () => held.entered)
    await f.reopen()
    barrier.resolve()
    if (phase === 'report') await until(async () => (await f.entries()).length === 1)
    await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
    await f.reopen()
    await f.harness.waitForIdle(context)
    expect(await f.entries()).toHaveLength(phase === 'report' ? 1 : 0)
    const requests = (
      await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
    ).items
    expect(requests.filter((input) => input.requestId?.startsWith('watchdog-retry:'))).toHaveLength(
      phase === 'retry' ? 1 : 0,
    )
  },
)

it('recognizes pi-ai retryable errors, and leaves a conversation that somebody resumed alone', async () => {
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    if (text === 'fail') return error(overloaded)
    if (text === 'hold')
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    return fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Resumed')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  await f.submit(branch, 'hold')
  await until(async () => f.held())
  f.advance(60_000)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(await f.entries()).toHaveLength(0)
  const inputs = (await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context))
    .items
  expect(inputs.some((input) => input.requestId?.startsWith('watchdog-retry:'))).toBe(false)
  f.release()
})

it("continues a run that failed on the user's answer to a card", async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Answered')
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.push({
      id: 7,
      from: 'user',
      to: branch,
      text: 'fail',
      at: 0,
      reply: true,
      re: 6,
      state: 'delivered',
    })
  }, context)
  await (await f.submit(branch, 'fail', 'board:7')).wait(context)
  await f.sleeping()
  f.advance(60_000)
  await until(async () => seen.length === 2)
  expect(seen[1]).toMatch(/^Your previous run stopped with a provider error/)
})

it('reports a faulted message delivery to its sender, once', async () => {
  const f = await fixture()
  const branch = await f.conversation('Favourites')
  const Delivery = defineTask<
    { message: { id: number; from: number; to: number } },
    { phase: 'deliver' },
    null
  >({
    name: 'board.delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: () => {
        throw new Error('messages needs subagents, which no enabled extension provides')
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  f.registry.install(defineExtension({ name: 'messages', tasks: [Delivery] }))
  await f.harness.commit(
    (tx) =>
      tx.createTask(
        Delivery,
        { message: { id: 5, from: f.ultimate, to: branch } },
        { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' } },
      ),
    context,
  )
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toEqual({
    conversation: branch,
    title: 'Favourites',
    error:
      'Message 5 to #' +
      branch +
      ' was not delivered: messages needs subagents, which no enabled extension provides',
    step: 'message delivery',
    retried: false,
  })
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
})

it('reports a faulted delivery from the user to @ultimate as a card, not a notice', async () => {
  const f = await fixture()
  const Delivery = defineTask<
    { message: { id: number; from: 'user'; to: number } },
    { phase: 'deliver' },
    null
  >({
    name: 'board.delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {
      deliver: () => {
        throw new Error('disposed')
      },
    },
    abort: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
  })
  f.registry.install(defineExtension({ name: 'messages', tasks: [Delivery] }))
  await f.harness.commit(
    (tx) =>
      tx.createTask(
        Delivery,
        { message: { id: 9, from: 'user', to: f.ultimate } },
        { conversationId: ROOT_CONVERSATION_ID, ownership: { kind: 'conversation' } },
      ),
    context,
  )
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({ step: 'message delivery' })
  expect(f.notices).toEqual([])
})

it('reports a generation running at installation without backfilling newer historical failures', async () => {
  const f = await fixture((transcript) => {
    if (inputText(transcript).startsWith('[run failed]')) return fauxAssistantMessage('ok')
    if (inputText(transcript) === 'historical') return error('old failure')
    return transcript.messages.at(-1)?.role === 'toolResult'
      ? error('in-flight failure')
      : fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
  }, false)
  const running = await f.conversation('In flight at install')
  const pending = await f.submit(running, 'in flight')
  await until(async () => f.held())
  const historical = await f.conversation('Already failed')
  await (await f.submit(historical, 'historical')).wait(context)
  await f.install()
  f.release()
  await pending.wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    conversation: running,
    error: 'in-flight failure',
  })
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
  expect(await f.tasks()).toHaveLength(1)
})

it('recovers missed failures without reporting historical failures on fresh install', async () => {
  const f = await fixture(
    (transcript) => (inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok')),
    false,
  )
  const branch = await f.conversation('Offline failure')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.install()
  await f.harness.waitForIdle(context)
  expect(await f.tasks()).toHaveLength(0)
  await f.detach()
  await (await f.submit(branch, 'fail')).wait(context)
  await f.reopen()
  await until(async () => (await f.entries()).length === 1)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
})

it.each([false, true])(
  'does not borrow retryability from history (no model: %s)',
  async (noModel) => {
    const f = await fixture((transcript) =>
      inputText(transcript) === 'fail'
        ? error('invalid configuration')
        : fauxAssistantMessage('ok'),
    )
    const branch = await f.conversation('Current failure')
    await f.harness.commit(async (tx) => {
      await tx.appendEntry(branch, {
        kind: 'pi.assistant',
        model: [
          fauxAssistantMessage([fauxToolCall('read', { path: 'README.md' })], {
            stopReason: 'toolUse',
          }),
        ],
      })
      await tx.appendEntry(branch, {
        kind: 'pi.assistant',
        model: [error(overloaded)],
      })
      if (noModel)
        await configure(tx, branch, { model: { provider: 'missing', modelId: 'missing' } })
    }, context)
    await (await f.submit(branch, 'fail')).wait(context)
    await until(async () => (await f.entries()).length === 1)
    expect((await f.entries())[0].data).toMatchObject({
      conversation: branch,
      step: 'read',
      retried: false,
      error: noModel ? 'Model missing/missing is not available' : 'invalid configuration',
    })
    f.advance(60_000)
    await f.harness.waitForIdle(context)
    expect((await f.tasks()).map((task) => task.state.status)).toEqual(['terminal'])
    expect(
      (
        await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context)
      ).items.some((input) => input.requestId?.startsWith('watchdog-retry:')),
    ).toBe(false)
  },
)

it('recovers no-model failures separately from earlier reply-expecting inputs and retry runs', async () => {
  const f = await fixture((transcript) =>
    inputText(transcript) === 'fail' ? error() : fauxAssistantMessage('ok'),
  )
  const branch = await f.conversation('Missing provider')
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Messages, ROOT_CONVERSATION_ID)).messages.push({
      id: 7,
      from: f.ultimate,
      to: branch,
      text: 'fail',
      at: 0,
      reply: true,
      state: 'delivered',
    })
  }, context)
  await f.detach()
  await (await f.submit(branch, 'fail', 'board:7')).wait(context)
  await f.harness.commit(
    (tx) => configure(tx, branch, { model: { provider: 'missing', modelId: 'missing' } }),
    context,
  )
  await (await f.submit(branch, 'retry', 'watchdog-retry:fixture')).wait(context)
  await (await f.submit(branch, 'manual')).wait(context)
  await f.reopen()
  await until(async () => (await f.entries()).length === 2)
  expect((await f.entries()).map((entry) => entry.data)).toEqual([
    {
      conversation: branch,
      title: 'Missing provider',
      error: 'Model missing/missing is not available',
      step: 'model request',
      retried: true,
    },
    {
      conversation: branch,
      title: 'Missing provider',
      error: 'Model missing/missing is not available',
      step: 'model request',
      retried: false,
    },
  ])
  expect(await f.tasks()).toHaveLength(2)
})

it('writes a display-only card into @ultimate’s own transcript when it fails after every retry, once across a replay', async () => {
  let modelCalls = 0
  const barrier = Promise.withResolvers<void>()
  const held = { phase: 'report' as const, entered: false, promise: barrier.promise }
  const f = await fixture(
    () => {
      modelCalls++
      return error(overloaded)
    },
    true,
    held,
  )
  await (await f.submit(f.ultimate, 'fail')).wait(context)
  for (const delay of RETRY_DELAYS_MS) {
    await f.sleeping()
    f.advance(delay)
    await until(
      async () =>
        held.entered || (await f.tasks()).every((task) => task.state.status !== 'running'),
    )
  }
  await until(async () => held.entered)
  await f.reopen()
  barrier.resolve()
  const own = () => f.entries(f.ultimate, 'watchdog.standing-failure')
  await until(async () => (await own()).length === 1)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await own()).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
  expect((await own())[0].data).toMatchObject({
    conversation: f.ultimate,
    retried: true,
    retries: RETRY_DELAYS_MS.length,
  })
  expect(f.notices).toEqual([])
  expect(modelCalls).toBe(RETRY_DELAYS_MS.length + 1)
})

it('reports a broken login at once, with a hint to log in again and no retry', async () => {
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    return text === 'fail'
      ? error('Claude Code is installed but not logged in. Run `claude auth login` and try again.')
      : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Logged out')
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    retried: false,
    hint: 'Run `claude auth login` in a terminal',
  })
  const inputs = (await f.host.scanSubmissions({ conversationId: branch }, 100, undefined, context))
    .items
  expect(inputs.some((input) => input.requestId?.startsWith('watchdog-retry:'))).toBe(false)
})

// Real errors from failed runs, and what the card's next step is.
it.each([
  [
    'OAuth refresh failed for anthropic: Anthropic token refresh request failed. url=https://platform.claude.com/v1/oauth/token; details=Error: HTTP request failed. status=400; body={"error": "invalid_grant", "error_description": "Refresh token not found or invalid"}',
    false,
    'Log in to anthropic again: ⌘K → Log in to a provider',
  ],
  [
    'OAuth refresh failed for openai: OpenAI OAuth token request failed (400): {\n  "error": "invalid_grant"\n}',
    false,
    'Log in to openai again: ⌘K → Log in to a provider',
  ],
  [
    'Claude Code is installed but not logged in. Run `claude auth login` and try again.',
    false,
    'Run `claude auth login` in a terminal',
  ],
  [
    'Incomplete Claude Code upstream response (status unknown, capture incomplete, relay failure Error)',
    true,
    undefined,
  ],
  [
    'Incomplete Claude Code upstream response (status unknown, capture incomplete, relay failure AggregateError)',
    true,
    undefined,
  ],
  [
    'Incomplete Claude Code upstream response (status 200, capture incomplete, relay failure Error, native retries denied 1)',
    true,
    undefined,
  ],
  [
    'Incomplete Claude Code upstream response (status 400, capture incomplete, upstream said: A maximum of 4 blocks with cache_control may be provided. Found 5.)',
    false,
    undefined,
  ],
  [overloaded, true, undefined],
  // A provider that went silent: no silent retries from Pi, one visible retry here.
  ['Model stream stalled: proxy/shopify/dev sent nothing for 300 s', true, undefined],
  [
    "Incomplete Claude Code upstream response (status 429, capture incomplete, upstream said: This request would exceed your account's rate limit. Please try again later.)",
    false,
    rateHint,
  ],
  ['429 Too Many Requests', false, rateHint],
  // Quota and billing errors are not rate limits Pi retries: they fail as usual, without the pause's hint.
  [
    'You exceeded your current quota, please check your plan and billing details. (insufficient_quota)',
    false,
    undefined,
  ],
  [
    'Claude Code billing: this request was charged to Claude usage credits instead of your plan limits (rate limit status allowed_warning, five_hour).',
    false,
    undefined,
  ],
  ['Overloaded (529)', true, undefined],
  // Two branches retried this for an hour before being handed to fresh ones (#1100481, #1111974).
  [
    "Claude Code request rewrite failed: Claude Code request has 190 user messages where Pi's history has 191",
    false,
    'This history does not map onto Claude Code’s request, so every retry fails the same way; switch this conversation to another model or hand its work to a fresh branch, and report the mismatch',
  ],
  // A conversation pinned to a provider whose login was removed (rog, 2026-10-25).
  [
    'Provider is not configured: openrouter',
    false,
    'openrouter has no login here. Log in again (⌘K → Log in to a provider), or message the conversation: its next run switches to a model that has one',
  ],
  [
    'Claude Code is not installed. Install it with `npm install -g @anthropic-ai/claude-code` or set PI_CLAUDE_CODE_COMMAND to the executable.',
    false,
    undefined,
  ],
  // Five runs failed on an expired gateway credential; their cards showed only the raw 401 body.
  [
    `401 {"type":"error","error":{"type":"authentication_error","message":"Credential has expired. Generate a new one at https://gateway.example.com","code":"token_expired","param":null},"location":"proxy","log_level":"warn","description":"The proxy threw an 'AuthenticationError' error","reason":"Credential has expired. Generate a new one at https://gateway.example.com","details":null}`,
    false,
    'The faux credential expired, so every retry fails the same way: generate a new one at https://gateway.example.com, then resume this conversation with a message',
  ],
  [
    '401 {"error":{"message":"Provided authentication token is expired.","code":"token_expired"}}',
    false,
    'The faux credential expired, so every retry fails the same way: log in to faux again (⌘K → Log in to a provider), then resume this conversation with a message',
  ],
] as const)('diagnoses %s', (text, temporary, hint) => {
  const message = error(text)
  expect(diagnose(text, message)).toEqual(hint ? { hint, temporary } : { temporary })
})

const ReceiptsDoc = defineDoc<{
  highWater?: number
  tasks: Record<string, true>
  pending?: Record<string, true>
}>({
  kind: 'watchdog.receipts',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  checkpointWhen: () => false,
  initial: () => ({ tasks: {} }),
})

it('advances the watermark past held tasks, tracking them in pending until they settle', async () => {
  const f = await fixture((transcript) => {
    if (inputText(transcript).startsWith('[run failed]')) return fauxAssistantMessage('ok')
    if (inputText(transcript) === 'fail') return error('boom')
    return transcript.messages.at(-1)?.role === 'toolResult'
      ? fauxAssistantMessage('done')
      : fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
  })
  const readReceipts = () => f.harness.snapshot(ReceiptsDoc, ROOT_CONVERSATION_ID, context)
  const generationTask = async (id: ConversationId) =>
    (
      await f.harness.commit(
        (tx) => tx.scanTasks({ conversationId: id, kind: 'pi.generation' }, 500),
        context,
      )
    ).items[0]

  // First failure runs and settles completely; reopen advances highWater past it and prunes its receipt.
  const first = await f.conversation('First')
  await (await f.submit(first, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  await f.harness.waitForIdle(context)
  expect(Object.keys((await readReceipts())!.tasks)).toHaveLength(1)

  await f.reopen()
  await f.harness.waitForIdle(context)
  expect((await readReceipts())!.tasks).toEqual({})

  // A held older task no longer pins the watermark: reopen advances highWater past the newer failure and
  // tracks the held task in pending instead, so the newer failure is reported exactly once across reopens.
  const blocker = await f.conversation('Blocker')
  await f.submit(blocker, 'hold')
  await until(async () => f.held())
  const heldIds = (
    await f.harness.commit((tx) => tx.scanTasks({ conversationId: blocker }, 500), context)
  ).items.map((task) => String(task.id))

  const second = await f.conversation('Second')
  await (await f.submit(second, 'fail')).wait(context)
  await until(async () => (await f.entries()).length === 2)
  await until(async () =>
    (await f.harness.commit((tx) => tx.scanTasks({}, 500), context)).items.every(
      (task) => task.conversationId === blocker || task.state.status === 'terminal',
    ),
  )
  const failedTask = await generationTask(second)
  expect(Object.keys((await readReceipts())!.tasks)).toEqual([String(failedTask.id)])

  await f.reopen()
  const duringHold = (await readReceipts())!
  expect(duringHold.tasks).toEqual({})
  expect(Object.keys(duringHold.pending ?? {})).toEqual(heldIds)
  expect(duringHold.highWater!).toBeGreaterThanOrEqual(failedTask.id)
  expect(await f.entries()).toHaveLength(2)

  // Once the held task finishes, the next reopen clears it from pending.
  f.release()
  await f.harness.waitForIdle(context)
  await f.reopen()
  await f.harness.waitForIdle(context)
  const afterRelease = (await readReceipts())!
  expect(afterRelease.tasks).toEqual({})
  expect(afterRelease.pending).toEqual({})
  expect(afterRelease.highWater!).toBeGreaterThanOrEqual(failedTask.id)
  expect(await f.entries()).toHaveLength(2)
})

it('reports a held task that fails after a reopen exactly once', async () => {
  const f = await fixture((transcript) => {
    if (inputText(transcript).startsWith('[run failed]')) return fauxAssistantMessage('ok')
    return transcript.messages.at(-1)?.role === 'toolResult'
      ? error('boom')
      : fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
  })
  const readReceipts = () => f.harness.snapshot(ReceiptsDoc, ROOT_CONVERSATION_ID, context)

  const blocker = await f.conversation('Blocker')
  await f.submit(blocker, 'hold')
  await until(async () => f.held())
  // The reopen moves the held conversation's tasks below the watermark and into pending; only that
  // lets the failure below, which the open scan will never see again, be reported at all.
  await f.reopen()

  await f.detach()
  f.release()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(0)

  await f.reopen()
  await until(async () => (await f.entries()).length === 1)
  await f.harness.waitForIdle(context)
  await f.reopen()
  await f.harness.waitForIdle(context)
  expect(await f.entries()).toHaveLength(1)
  expect((await readReceipts())!.pending).toEqual({})
  expect(f.notices).toEqual([])
})

const continuations = async (f: Awaited<ReturnType<typeof fixture>>, id: ConversationId) =>
  (await f.host.scanSubmissions({ conversationId: id }, 100, undefined, context)).items.filter(
    (input) => input.requestId?.startsWith('watchdog-retry:'),
  )
const HOURS = 60 * 60_000

it('holds a continuation that falls due while the host sleeps until it woke and settled, then sends it once', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Lid closed')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  f.suspend(2 * HOURS)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  f.tick()
  f.advance(SETTLE_MS)
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  f.advance(WAKE_POLL_MS)
  await until(async () => seen.length === 2)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(seen[1]).toContain('Your previous run stopped with a provider error')
  expect(await continuations(f, branch)).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
})

it('waits for the network before it continues, and sends nothing while the provider does not resolve', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Offline')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  f.offline()
  for (let poll = 0; poll < 3; poll++) {
    f.advance(WAKE_POLL_MS)
    await until(async () => f.probed.length === poll + 1)
    await f.harness.waitForIdle(context)
  }
  expect(seen).toEqual(['fail'])
  expect(f.probed[0]).toBe('localhost')
  f.offline(false)
  f.advance(WAKE_POLL_MS)
  await until(async () => seen.length === 2)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(await continuations(f, branch)).toHaveLength(1)
  expect(await f.entries()).toHaveLength(0)
})

it('sends the continuation anyway after 30 minutes offline while awake, so a dead provider still reports', async () => {
  const seen: string[] = []
  const unreachable = 'Connection error.: getaddrinfo ENOTFOUND localhost'
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' || text.startsWith('Your previous run')
      ? error(unreachable)
      : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Dead provider')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  f.offline()
  for (let waited = 0; waited < OFFLINE_LIMIT_MS; waited += WAKE_POLL_MS) {
    f.advance(WAKE_POLL_MS)
    await until(async () => f.probed.length === waited / WAKE_POLL_MS + 1)
    await f.harness.waitForIdle(context)
  }
  expect(seen).toEqual(['fail'])
  f.advance(WAKE_POLL_MS)
  await until(async () => seen.length === 2)
  await until(async () => (await f.tasks()).length === 2)
  const next = (await f.tasks()).find((task) => task.state.status !== 'terminal')!
  expect(next.input).toMatchObject({ retries: 1, error: unreachable })
  expect(next.input).not.toHaveProperty('cutOffBySleep')
})

it('continues a run that failed while the host slept without counting it, and a repeated stall across the sleep does not stop it', async () => {
  const stall = 'Model stream stalled: anthropic/claude-opus-5-5 sent nothing for 300 s'
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    if (text === 'fail' || seen.length === 2) return error(stall)
    return fauxAssistantMessage('recovered')
  })
  const branch = await f.conversation('Stalled in the dark')
  f.suspend(3 * HOURS)
  await (await f.submit(branch, 'fail')).wait(context)
  await until(async () => (await f.tasks()).length === 1)
  expect((await f.tasks())[0].input).toMatchObject({
    retries: 0,
    temporary: true,
    cutOffBySleep: true,
    error: stall,
  })
  expect((await f.tasks())[0].input).not.toHaveProperty('hint')
  f.tick()
  f.advance(SETTLE_MS)
  f.advance(WAKE_POLL_MS)
  await until(async () => seen.length === 2)
  await until(async () => (await f.tasks()).length === 2)
  const second = (await f.tasks()).find((task) => task.state.status !== 'terminal')!
  expect(second.input).toMatchObject({ retries: 1, temporary: true, error: stall })
  expect(second.input).not.toHaveProperty('cutOffBySleep')
  f.advance(RETRY_DELAYS_MS[1])
  await until(async () => seen.length === 3)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(await f.entries()).toHaveLength(0)
  expect(await continuations(f, branch)).toHaveLength(2)
})

it('wakes a conversation whose report arrived while the host slept, once it woke', async () => {
  const report = '[subagent 7 (scout) answered] The answer is 42.'
  const transcripts: string[][] = []
  const f = await fixture((transcript) => {
    const texts = transcript.messages.flatMap((message) =>
      message.role === 'user' && typeof message.content === 'string' ? [message.content] : [],
    )
    transcripts.push(texts)
    return texts.at(-1) === report
      ? error('Connection error.: getaddrinfo ENOTFOUND proxy.shopify.ai')
      : fauxAssistantMessage('read the report')
  })
  const parent = await f.conversation('Coordinator')
  f.suspend(HOURS)
  await (await f.submit(parent, report)).wait(context)
  await until(async () => (await f.tasks()).length === 1)
  expect((await f.tasks())[0].input).toMatchObject({ cutOffBySleep: true })
  // The next dark wake passes the continuation's deadline: still asleep, so nothing is sent.
  f.suspend(30 * 60_000)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  expect(transcripts).toHaveLength(1)
  f.tick()
  f.advance(2 * WAKE_POLL_MS)
  await until(async () => transcripts.length === 2)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  expect(transcripts[1]).toContain(report)
  expect(transcripts[1].at(-1)).toContain('Your previous run stopped with a provider error')
  expect(await f.entries()).toHaveLength(0)
})

it('sends no continuation when the conversation ran again while the host slept', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Resumed by hand')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  f.suspend(2 * HOURS)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  f.tick()
  await (await f.submit(branch, 'carry on')).wait(context)
  f.advance(SETTLE_MS + WAKE_POLL_MS)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail', 'carry on'])
  expect(await continuations(f, branch)).toHaveLength(0)
})

it('subagent Stop cancels a continuation that waits for the host to wake', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const parent = await f.conversation('Coordinator')
  const child = await f.conversation('Scout', parent)
  await (await f.submit(child, 'fail')).wait(context)
  await f.sleeping()
  f.suspend(2 * HOURS)
  await until(async () =>
    (await f.tasks()).some(
      (task) => task.state.status === 'sleeping' && task.state.until === f.now() + WAKE_POLL_MS,
    ),
  )
  await f.stop(child, parent)
  f.tick()
  f.advance(SETTLE_MS + WAKE_POLL_MS)
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail'])
  expect(await continuations(f, child)).toHaveLength(0)
  expect(await f.entries(parent)).toHaveLength(0)
})

it('still reports a run with no model at once when it fails while the host sleeps', async () => {
  const f = await fixture()
  const branch = await f.conversation('No model in the dark')
  await f.harness.commit(
    (tx) => configure(tx, branch, { model: { provider: 'missing', modelId: 'missing' } }),
    context,
  )
  f.suspend(HOURS)
  await (await f.submit(branch, 'hello')).wait(context)
  await until(async () => (await f.entries()).length === 1)
  expect((await f.entries())[0].data).toMatchObject({
    conversation: branch,
    error: 'Model missing/missing is not available',
    retried: false,
  })
  expect((await f.tasks())[0].input).not.toHaveProperty('cutOffBySleep')
})

it('sends no continuation when the conversation ran again while the network check was pending', async () => {
  const seen: string[] = []
  const f = await fixture((transcript) => {
    const text = inputText(transcript)
    seen.push(text)
    return text === 'fail' ? error(overloaded) : fauxAssistantMessage('ok')
  })
  const branch = await f.conversation('Resumed during the probe')
  await (await f.submit(branch, 'fail')).wait(context)
  await f.sleeping()
  const answerProbe = f.holdProbe()
  f.advance(RETRY_DELAYS_MS[0])
  await until(async () => f.probed.length === 1)
  await (await f.submit(branch, 'carry on')).wait(context)
  answerProbe()
  await until(async () => (await f.tasks()).every((task) => task.state.status === 'terminal'))
  await f.harness.waitForIdle(context)
  expect(seen).toEqual(['fail', 'carry on'])
  expect(await continuations(f, branch)).toHaveLength(0)
})
