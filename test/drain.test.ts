import { resolve } from 'node:path'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { defineExtension, defineTask } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { context, DRAIN_TIMED_OUT, prepareHarness } from '../server/harness.ts'
import type { HostOptions, OpenHost, PreparedHost } from '../server/harness.ts'
import { RESTART_ABORTED, SWAP_IN_PROGRESS } from '../server/drain.ts'
import type { DrainingInfo } from '../shared/protocol.ts'
import { attach, fauxServer, held, post, temp, until } from './helpers.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

type Approval = Parameters<PreparedHost['restart']>[0]
const approve: Approval = async () => {}
const completeSwap: NonNullable<HostOptions['swap']> = async (approved) => {
  await approved(7)
  return ''
}

async function fixture(swap = vi.fn<typeof completeSwap>(completeSwap)) {
  const home = await temp('ultimate-drain-')
  const changes: (DrainingInfo | undefined)[] = []
  const gates = new Map<number, ReturnType<typeof Promise.withResolvers<void>>>()
  const parked = Promise.withResolvers<void>()
  const unwind = Promise.withResolvers<void>()
  let opened: OpenHost | undefined
  const prepared: PreparedHost = await prepareHarness({
    ultimateRoot: home,
    home,
    userHome: home,
    conversations: () => (opened ? [{ id: opened.root.id, label: 'Fixture', title: 'Root' }] : []),
    onDrainChange: () => changes.push(prepared.draining()),
    swap,
  })
  const gatedTask = (name: string) =>
    defineTask<{ gate: number; park: boolean }, { phase: 'deliver' }, null>({
      name,
      version: 1,
      initial: () => ({ phase: 'deliver' }),
      phases: {
        deliver: async ({ input }, runtime, caller) => {
          await gates.get(input.gate)!.promise
          if (input.park) {
            await runtime.sleepUntil(runtime.now() + 60_000, { phase: 'deliver' }, caller)
            parked.resolve()
            await unwind.promise
          } else {
            await runtime.commit(
              () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
              caller,
            )
          }
        },
      },
      abort: (_task, runtime, caller) =>
        runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), caller),
    })
  const work = gatedTask('drain-test.work')
  const passive = gatedTask('ultimate.subagent-reporter')
  prepared.registry.install(defineExtension({ name: 'drain-test', tasks: [work, passive] }))
  opened = await prepared.open()
  cleanups.push(async () => {
    unwind.resolve()
    for (const gate of gates.values()) gate.resolve()
    await opened?.close()
  })
  const start = async ({ background = false, park = false } = {}) => {
    const gate = Promise.withResolvers<void>()
    const key = gates.size
    gates.set(key, gate)
    const { harness, root } = opened!
    const task = await harness.commit(
      (tx) =>
        tx.createTask(
          background ? passive : work,
          { gate: key, park },
          {
            conversationId: root.id,
            ownership: { kind: 'conversation' },
            background,
          },
        ),
      context,
    )
    await until(async () =>
      (await harness.inspect(context)).tasks.some(
        ({ record, state }) => record.id === task && state.kind === 'running',
      ),
    )
    return { task, finish: gate.resolve }
  }
  return {
    prepared,
    changes,
    swap,
    start,
    parked: parked.promise,
    scheduling: async () => (await opened!.harness.inspect(context)).scheduling,
    inspect: () => opened!.harness.inspect(context),
    async reopen() {
      await opened!.close()
      opened = await prepared.open()
    },
  }
}

it('publishes progress from task commits and swaps when the last task parks, without waiting for passive or excluded tasks', async () => {
  const f = await fixture()
  const first = await f.start()
  const last = await f.start({ park: true })
  const passive = await f.start({ background: true })
  const excluded = await f.start()
  const restarting = f.prepared.restart(
    async (generation) => {
      expect(generation).toBe(7)
      expect(f.prepared.draining()).toBeUndefined()
      expect(await f.scheduling()).toBe('paused')
    },
    { drain: { excludeTaskId: excluded.task, reason: 'Requested' } },
  )

  await until(() => f.changes.length !== 0)
  expect(f.prepared.draining()).toMatchObject({
    reason: 'Requested',
    tasks: [
      { task: first.task, title: 'Fixture', what: 'drain-test.work' },
      { task: last.task, title: 'Fixture', what: 'drain-test.work' },
    ],
  })
  expect(f.swap).not.toHaveBeenCalled()
  first.finish()
  await until(() => f.prepared.draining()?.tasks.length === 1)
  expect(f.prepared.draining()?.tasks[0].task).toBe(last.task)
  last.finish()
  await f.parked
  expect((await f.inspect()).tasks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        record: expect.objectContaining({
          id: last.task,
          state: expect.objectContaining({ status: 'sleeping' }),
        }),
        state: { kind: 'running' },
      }),
      expect.objectContaining({
        record: expect.objectContaining({ id: passive.task }),
        state: { kind: 'running' },
      }),
      expect.objectContaining({
        record: expect.objectContaining({ id: excluded.task }),
        state: { kind: 'running' },
      }),
    ]),
  )
  expect(await restarting).toBe('')
  expect(f.changes.map((info) => info?.tasks.map(({ task }) => task))).toEqual([
    [first.task, last.task],
    [last.task],
    undefined,
  ])
  expect(await f.scheduling()).toBe('running')
})

it('swaps an idle harness without publishing drain progress', async () => {
  const f = await fixture()
  const approved = vi.fn<Approval>(async () => {
    expect(await f.scheduling()).toBe('paused')
    expect(f.prepared.draining()).toBeUndefined()
  })
  expect(await f.prepared.restart(approved)).toBe('')
  expect(approved).toHaveBeenCalledWith(7)
  expect(f.changes).toEqual([])
  expect(await f.scheduling()).toBe('running')
})

it.each(['abort', 'force'] as const)(
  'handles a drain deadline with onTimeout: %s',
  async (onTimeout) => {
    const f = await fixture()
    await f.start()
    if (onTimeout === 'abort') f.prepared.hold('pause')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const approved = vi.fn<Approval>(async () => {
      expect(await f.scheduling()).toBe('paused')
      expect(f.prepared.draining()).toBeUndefined()
    })
    const restarting = f.prepared.restart(approved, { drain: { timeoutMs: 100, onTimeout } })
    await until(() => f.prepared.draining() !== undefined)
    await vi.advanceTimersByTimeAsync(99)
    expect(f.swap).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(await restarting).toBe(onTimeout === 'abort' ? DRAIN_TIMED_OUT : '')
    expect(approved).toHaveBeenCalledTimes(onTimeout === 'abort' ? 0 : 1)
    expect(f.swap).toHaveBeenCalledTimes(onTimeout === 'abort' ? 0 : 1)
    expect(f.prepared.draining()).toBeUndefined()
    expect(await f.scheduling()).toBe(onTimeout === 'abort' ? 'paused' : 'running')
    f.prepared.release('pause')
    expect(await f.scheduling()).toBe('running')
  },
)

it('lets a forced caller join a drain, but refuses overlap after approval has started', async () => {
  const f = await fixture()
  await f.start()
  const original = vi.fn<Approval>(async () => {
    expect(f.prepared.draining()).toBeUndefined()
    expect(await f.scheduling()).toBe('paused')
    expect(await f.prepared.restart(approve, { force: true })).toBe(SWAP_IN_PROGRESS)
  })
  const joined = vi.fn<Approval>(approve)
  const restarting = f.prepared.restart(original)
  await until(() => f.prepared.draining() !== undefined)
  expect(await f.prepared.restart(approve)).toBe(SWAP_IN_PROGRESS)
  expect(await Promise.all([restarting, f.prepared.restart(joined, { force: true })])).toEqual([
    '',
    '',
  ])
  expect(original).toHaveBeenCalledExactlyOnceWith(7)
  expect(joined).toHaveBeenCalledExactlyOnceWith(7)
  expect(f.swap).toHaveBeenCalledTimes(1)
})

it('aborts an active drain without swapping and releases its hold', async () => {
  const f = await fixture()
  await f.start()
  const controller = new AbortController()
  const restarting = f.prepared.restart(approve, { signal: controller.signal })
  await until(() => f.prepared.draining() !== undefined)
  controller.abort()
  expect(await restarting).toBe(RESTART_ABORTED)
  expect(f.swap).not.toHaveBeenCalled()
  expect(f.prepared.draining()).toBeUndefined()
  expect(await f.scheduling()).toBe('running')
})

it.each([false, true])(
  'releases the drain after swap failure and reacquire (paused: %s)',
  async (paused) => {
    const swap = vi.fn<NonNullable<HostOptions['swap']>>()
    const f = await fixture(swap)
    if (paused) f.prepared.hold('pause')
    swap.mockImplementation(async () => {
      await f.reopen()
      expect(await f.scheduling()).toBe('paused')
      return 'boot failed'
    })
    expect(await f.prepared.restart(approve)).toBe('boot failed')
    expect(await f.scheduling()).toBe(paused ? 'paused' : 'running')
    f.prepared.release('pause')
    expect(await f.scheduling()).toBe('running')
  },
)

it('streams restart progress and approves both HTTP callers when Force skips the wait', async () => {
  const home = await temp('ultimate-drain-http-')
  const began = Promise.withResolvers<void>()
  const faux = fauxProvider()
  faux.setResponses([
    (...args) => {
      began.resolve()
      return held(...args)
    },
  ])
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    home,
    userHome: home,
    faux,
    swap: completeSwap,
  })
  cleanups.push(server.close)
  const stream = await attach(server)
  cleanups.push(() => stream.close())
  expect(await post(server, '/api/restart', { force: 'true' })).toEqual({
    status: 400,
    data: { error: 'Expected boolean force' },
  })
  await server.root.submit({ type: 'input', content: 'go' }, context)
  await began.promise
  const normal = post(server, '/api/restart')
  await until(() => stream.system().draining !== undefined)
  expect(stream.system().draining).toMatchObject({
    reason: 'Restart requested',
    tasks: [{ conversationId: server.root.id, what: 'model response' }],
  })
  const forced = post(server, '/api/restart', { force: true })
  const approved = { status: 202, data: { ok: true, generation: 7 } }
  expect(await Promise.all([normal, forced])).toEqual([approved, approved])
  await until(() => stream.system().draining === undefined)
})
