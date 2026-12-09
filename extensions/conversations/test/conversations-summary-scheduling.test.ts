import type { ToolRegistration } from '@earendil-works/pi-durable'
import { until } from '../../../test/helpers.ts'
import { awaitWithContext } from '@earendil-works/chord/context'
import { Subagents } from '../../subagents/api.ts'
import { obj } from '@earendil-works/pi-schema'
import type { JsonObject } from '@earendil-works/pi-ai'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  defineTask,
  defineTool,
  GenerationTask,
  hook,
  LiveDoc,
} from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Summaries, setAutomaticSummaries } from '../summary.ts'
import { IntentSummarized, ReplySummarized, SummaryDiscarded } from '../entries.shared.ts'
import { held, launch, work } from './conversations-summary-helpers.ts'

it.each(['agent', 'lander'])(
  'ends a summary admitted before the conversation became a standing %s without writing it',
  async (label) => {
    const f = await launch()
    let release!: () => void
    const gate = new Promise<void>((done) => {
      release = done
    })
    f.generated.mockImplementationOnce(async (_models, _input, signal) => {
      await held(gate, signal)
      return {
        activity: 'Implemented the sidebar.',
        title: 'A generated title',
        summary: 'A generated summary.',
        feature: 'Sidebar',
      }
    })
    f.server.host.faux!.setResponses([fauxAssistantMessage('A finished answer.')])
    const input = await f.server.root.submit({ type: 'input', content: 'Continue.' }, context)
    expect((await input.wait(context)).status).toBe('done')
    await until(async () => (await f.read())?.status === 'pending')
    await f.server.harness.commit(async (tx) => {
      Object.assign(await tx.doc(Metadata, f.server.root.id), { label, title: `@${label}` })
      await setAutomaticSummaries(tx, f.server.root.id, false)
    }, context)
    release()
    await until(async () => (await work(f.server.harness)).length === 0)
    expect(f.generated).toHaveBeenCalledTimes(1)
    const state = await f.read()
    expect(state).not.toHaveProperty('pending')
    expect(state).not.toHaveProperty('status')
    expect(state).not.toHaveProperty('assessmentStatus')
    expect(state).not.toHaveProperty('summary')
    expect(state).not.toHaveProperty('feature')
    expect(state).not.toHaveProperty('activity')
    expect((await f.entries()).filter((entry) => ReplySummarized.is(entry))).toEqual([])
    expect(await f.titleChanges()).toEqual([])
    expect(await f.server.harness.snapshot(Metadata, f.server.root.id, context)).toMatchObject({
      title: `@${label}`,
    })
  },
)

it.each([false, true])(
  'refreshes during an actual subagent start, background=%s, while parent and child are busy',
  async (background) => {
    const fixture = await launch(true)
    const { server } = fixture
    let release!: () => void
    const gate = new Promise<void>((done) => {
      release = done
    })
    const holding = new Set<number>()
    let replayed = false
    const interrupted = new Error('Replay after committed creation, before result receipt')
    server.host.registry.install(
      defineExtension({
        name: 'spawn-replay',
        wraps: [
          {
            kind: 'tool',
            tool: 'subagent',
            wrap: (tool: ToolRegistration): ToolRegistration => ({
              ...tool,
              execute: async (args, api, toolContext) => {
                try {
                  return await tool.execute(
                    args,
                    {
                      ...api,
                      details: async (value, caller) => {
                        if (!replayed) {
                          replayed = true
                          throw interrupted
                        }
                        return api.details(value, caller)
                      },
                    },
                    toolContext,
                  )
                } catch (error) {
                  if (error !== interrupted) throw error
                  return tool.execute(args, api, toolContext)
                }
              },
            }),
          },
        ],
      }),
    )
    server.host.registry.install(
      defineExtension({
        name: 'summary-hold',
        tools: [
          defineTool({
            name: 'summary_hold',
            description: 'Hold work until released',
            parameters: obj({}),
            execute: async (_args, api, toolContext) => {
              holding.add(api.conversationId)
              await awaitWithContext(gate, toolContext)
              return { output: [{ type: 'text', text: 'Released' }] }
            },
          }),
        ],
      }),
    )
    server.host.faux!.setResponses([
      fauxAssistantMessage(
        [
          { type: 'text', text: 'Plan: delegate the sidebar implementation, then verify it.' },
          fauxToolCall('subagent', {
            action: 'start',
            agent: 'summary-child',
            task: 'Implement the sidebar plan.',
            background,
          }),
        ],
        { stopReason: 'toolUse' },
      ),
      fauxAssistantMessage([fauxToolCall('summary_hold', {})], { stopReason: 'toolUse' }),
      fauxAssistantMessage([fauxToolCall('summary_hold', {})], { stopReason: 'toolUse' }),
    ])
    const submission = await server.root.submit(
      { type: 'input', content: 'Plan and implement the sidebar.' },
      context,
    )
    try {
      await until(async () => (await fixture.read())?.status === 'ready')
      const agents = Object.values(
        (await server.harness.snapshot(Subagents, server.root.id, context))!.agents,
      )
      expect(agents).toHaveLength(1)
      expect(replayed).toBe(true)
      const child = agents[0].conversationId
      await until(() => holding.has(child))
      expect((await server.harness.snapshot(LiveDoc, child, context))?.run).toBeDefined()
      expect((await server.harness.snapshot(LiveDoc, server.root.id, context))?.run).toBeDefined()
      expect((await submission.status(context)).status).toBe('placed')
      expect((await fixture.read())?.exchanges).toBe(0)
      expect((await fixture.read())?.activity).toBeUndefined()
      expect((await fixture.read())?.summary).toBe('Added concise summaries to the sidebar.')
      expect((await server.harness.snapshot(Metadata, server.root.id, context))?.title).toBe(
        'Improve the conversation sidebar',
      )
      expect(fixture.generated).toHaveBeenCalledTimes(1)
      expect(fixture.generated.mock.calls[0][1]).toContain(
        'Plan: delegate the sidebar implementation',
      )
      expect(fixture.generated.mock.calls[0][1]).toContain('Implement the sidebar plan.')
      expect(fixture.generated.mock.calls[0][5]).toBe('spawn')
    } finally {
      server.host.faux!.appendResponses(
        Array.from({ length: 6 }, () => fauxAssistantMessage('Completed delegated work.')),
      )
      release()
    }
    await submission.wait(context)
    await server.harness.waitForIdle(context)
    await until(
      async () => ((await fixture.read())?.exchanges ?? 0) >= 1 && !(await fixture.read())?.pending,
    )
    expect(fixture.generated.mock.calls.filter((call) => call[5] === 'spawn')).toHaveLength(1)
    expect(fixture.generated.mock.calls.some((call) => call[5] === 'reply' && call[3])).toBe(true)
    const child = Object.values(
      (await server.harness.snapshot(Subagents, server.root.id, context))!.agents,
    )[0].conversationId
    const actions: JsonObject[] = [
      { action: 'start', agent: 'missing-agent', task: 'Must fail' },
      { action: 'message', id: child, text: 'Follow up', background: true },
      { action: 'wait', id: child },
    ]
    for (const args of actions) {
      server.host.faux!.setResponses([
        fauxAssistantMessage([fauxToolCall('subagent', args)], { stopReason: 'toolUse' }),
        ...Array.from({ length: 6 }, () => fauxAssistantMessage('Final reply.')),
      ])
      await (
        await server.root.submit({ type: 'input', content: 'Exercise a non-spawn action' }, context)
      ).wait(context)
      await server.harness.waitForIdle(context)
      await until(async () =>
        (await work(server.harness)).every((task) => task.record.kind !== 'conversations.summary'),
      )
      expect(fixture.generated.mock.calls.filter((call) => call[5] === 'spawn')).toHaveLength(1)
    }
  },
)

it.each(['rename', 'newer'] as const)('protects a held spawn result after %s', async (change) => {
  const fixture = await launch()
  await fixture.exchange()
  const answer = (await fixture.read())!.lastAnswer!
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  fixture.generated.mockImplementationOnce(async (_models, _input, signal) => {
    await held(gate, signal)
    return {
      activity: 'Must not publish',
      title: 'Old spawn title',
      summary: 'Old spawn summary',
    }
  })
  await fixture.spawn(answer)
  await until(() => fixture.generated.mock.calls.length === 2)
  try {
    if (change === 'rename') await fixture.action('rename', 'Manual title')
    else await fixture.exchange()
  } finally {
    release()
  }
  await until(async () => (await work(fixture.server.harness)).length === 0)
  await until(async () => !(await fixture.read())?.pending)
  const state = await fixture.read()
  const title = (await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context))
    ?.title
  expect(state?.activity).not.toBe('Must not publish')
  expect(title).toBe(change === 'rename' ? 'Manual title' : 'Improve the conversation sidebar')
  expect(state?.summary).toBe(
    {
      rename: 'Old spawn summary',
      newer: 'Added concise summaries to the sidebar.',
    }[change],
  )
  expect(state?.exchanges).toBe({ rename: 1, newer: 2 }[change])
})

it('settles a held spawn superseded by the next exchange, which publishes its own summary', async () => {
  const fixture = await launch()
  await fixture.exchange()
  const before = (await fixture.read())!
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  fixture.generated.mockImplementationOnce(async (_models, _input, signal) => {
    await held(gate, signal)
    return { activity: 'Old spawn', title: 'Old spawn', summary: 'Old spawn' }
  })
  await fixture.spawn(before.lastAnswer!)
  await until(() => fixture.generated.mock.calls.length === 2)
  expect((await fixture.read())?.status).toBe('pending')
  fixture.generated.mockResolvedValueOnce({
    activity: 'Refined the sidebar.',
    title: 'Refine the sidebar',
    summary: 'Refined the sidebar.',
  })
  try {
    await fixture.exchange()
    const state = await fixture.read()
    expect(state?.pending).toBeUndefined()
    expect(state?.assessmentStatus).toBe('ready')
    expect(state?.exchanges).toBe(2)
    expect(state?.summary).toBe('Refined the sidebar.')
    expect(fixture.generated.mock.calls.at(-1)![3]).toBe(true)
    expect(state?.status).toBe('ready')
  } finally {
    release()
  }
  await until(async () => (await work(fixture.server.harness)).length === 0)
  expect((await fixture.read())?.status).toBe('ready')
  const discarded = (await fixture.entries()).filter((entry) => SummaryDiscarded.is(entry))
  expect(discarded.map((entry) => entry.data)).toEqual([
    {
      reason: 'stale',
      cause: 'superseded',
      model: 'openai-codex/gpt-6-luna',
      at: expect.any(Number),
    },
  ])
  const spawnTask = await fixture.server.harness.getTask(discarded[0].byTaskId!, context)
  expect(spawnTask?.kind).toBe('conversations.summary')
  expect(spawnTask?.input).toMatchObject({ spawn: { answer: before.lastAnswer } })
  expect((await fixture.read())?.summary).toBe('Refined the sidebar.')
})

it('assesses owned children without renaming them, summarizes ownerless forks, and does not backfill', async () => {
  const fixture = await launch()
  const root = fixture.server.root
  await fixture.server.harness.commit(
    (tx) =>
      tx.appendEntry(root.id, {
        kind: 'pi.user',
        model: [{ role: 'user', content: 'Historical input', timestamp: 1 }],
      }),
    context,
  )
  expect(fixture.generated).not.toHaveBeenCalled()
  const anchor = defineTask<null, { phase: 'done' }, null>({
    name: 'summary-anchor',
    version: 1,
    initial: () => ({ phase: 'done' }),
    phases: {
      done: async (_task, runtime, caller) => {
        await runtime.commit(
          () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
          caller,
        )
      },
    },
    abort: async (_task, runtime, caller) => {
      await runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), caller)
    },
  })
  const child = await fixture.server.harness.commit(async (tx) => {
    const owner = await tx.createTask(anchor, null, {
      ownership: { kind: 'conversation' },
      conversationId: root.id,
      background: true,
    })
    const created = await tx.createConversation({ ownership: { kind: 'task', taskId: owner } })
    Object.assign(await tx.doc(Metadata, created.id), {
      title: 'Scout the task boundaries',
      label: 'scout',
    })
    return created
  }, context)
  const entry = await fixture.server.harness.commit(
    (tx) =>
      tx.appendEntry(root.id, {
        kind: 'pi.assistant',
        model: [fauxAssistantMessage('Historical answer.')],
      }),
    context,
  )
  const fork = await root.fork(entry.id, { ownership: { kind: 'ownerless' } }, context)
  const inherited = await fixture.entries(fork.id)
  expect(inherited.some((item) => item.kind === 'pi.user')).toBe(true)
  expect(inherited.some((item) => item.kind === 'pi.assistant')).toBe(true)
  expect(inherited.every((item) => item.conversationId === root.id)).toBe(true)
  for (const id of [child.id, fork.id]) {
    fixture.server.host.faux!.setResponses([fauxAssistantMessage('Child answer.')])
    const conversation = (await fixture.server.harness.conversation(id, context))!
    expect(
      (
        await (
          await conversation.submit({ type: 'input', content: 'Child input' }, context)
        ).wait(context)
      ).status,
    ).toBe('done')
  }
  await until(
    async () =>
      (await fixture.server.harness.snapshot(Summaries, child.id, context))?.assessmentStatus ===
      'ready',
  )
  expect((await fixture.server.harness.snapshot(Summaries, child.id, context))?.exchanges).toBe(1)
  expect(
    (await fixture.server.harness.snapshot(Summaries, child.id, context))?.summary,
  ).toBeUndefined()
  expect(await fixture.server.harness.snapshot(Metadata, child.id, context)).toMatchObject({
    title: 'Scout the task boundaries',
    label: 'scout',
  })
  await until(
    async () =>
      (await fixture.server.harness.snapshot(Summaries, fork.id, context))?.assessmentStatus ===
      'ready',
  )
  expect((await fixture.server.harness.snapshot(Summaries, fork.id, context))?.exchanges).toBe(1)
  expect(fixture.generated).toHaveBeenCalledTimes(3)
  expect(await fixture.titleChanges(child.id)).toEqual([])
  expect(await fixture.titleChanges(fork.id)).toEqual([
    expect.objectContaining({
      data: expect.objectContaining({ title: 'Improve the conversation sidebar' }),
    }),
  ])
  await fixture.exchange()
  expect(fixture.generated).toHaveBeenCalledTimes(4)
  expect(fixture.generated.mock.calls.filter((call) => call[5] === 'intent')).toHaveLength(1)
})

it('rejects an older response after a newer scheduled summary has completed', async () => {
  const fixture = await launch()
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  fixture.generated.mockImplementationOnce(async (_models, _input, signal) => {
    await held(gate, signal)
    return {
      activity: 'Implemented the requested sidebar changes.',
      title: 'An older stale title',
      summary: 'Older stale summary.',
    }
  })
  for (let count = 1; count <= 4; count++) {
    fixture.server.host.faux!.setResponses([fauxAssistantMessage('Done.')])
    await (
      await fixture.server.root.submit({ type: 'input', content: `Exchange ${count}` }, context)
    ).wait(context)
    await until(async () => (await fixture.read())?.exchanges === count)
    if (count === 1) await until(() => fixture.generated.mock.calls.length === 1)
    else await until(async () => (await fixture.read())?.assessmentStatus === 'ready')
  }
  await until(async () => (await fixture.read())?.status === 'ready')
  release()
  await until(async () => (await work(fixture.server.harness)).length === 0)
  expect((await fixture.read())?.summary).toBe('Added concise summaries to the sidebar.')
  expect(
    (await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context))?.title,
  ).toBe('Improve the conversation sidebar')
  expect(await fixture.titleChanges()).toHaveLength(1)
})

it('publishes initial intent while the main model request is blocked, once across retries and reopen', async () => {
  const fixture = await launch(false, true)
  const { server } = fixture
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  server.host.registry.install(
    defineExtension({
      ...server.host.registry.snapshot().extension('conversations')!,
      tools: [
        defineTool({
          name: 'intent_probe',
          description: 'Probe another model round',
          parameters: obj({}),
          execute: async () => ({ output: [{ type: 'text', text: 'Continue' }] }),
        }),
      ],
      hooks: [
        ...server.host.registry.snapshot().extension('conversations')!.hooks!,
        hook(GenerationTask, {
          beforeRequest: async (_request, _api, caller) => {
            await awaitWithContext(gate, caller)
            return undefined
          },
        }),
      ],
    }),
  )
  server.host.faux!.setResponses([
    fauxAssistantMessage([fauxToolCall('intent_probe', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Final answer.'),
  ])
  const submission = await server.root.submit(
    { type: 'input', content: 'Build a sidebar.' },
    context,
  )
  const intents = () =>
    fixture.server.harness.commit(
      async (tx) =>
        (await tx.scanEntries({ conversationId: fixture.server.root.id }, 100)).items.filter(
          (entry) => IntentSummarized.is(entry),
        ),
      context,
    )
  try {
    await until(async () => (await intents()).length === 1)
    expect((await submission.status(context)).status).toBe('placed')
    expect((await fixture.read())?.exchanges).toBe(0)
    expect((await fixture.read())?.activity).toBeUndefined()
    expect(fixture.generated.mock.calls.map((call) => call[5])).toEqual(['intent'])
    expect(fixture.generated.mock.calls[0][1]).toContain('Build a sidebar.')
    const entries = await intents()
    expect(entries[0].data).toEqual({
      summary: 'Added concise summaries to the sidebar.',
      model: 'openai-codex/gpt-6-luna',
      at: expect.any(Number),
    })
    expect(entries[0].model).toBeUndefined()
    const view = await server.root.context(context)
    expect(JSON.stringify(view.messages)).not.toContain('Added concise summaries')
    expect(
      view.contributions[view.entries.findIndex((entry) => entry.id === entries[0].id)],
    ).toEqual([])
  } finally {
    release()
  }
  await submission.wait(context)
  await until(
    async () => (await fixture.read())?.exchanges === 1 && !(await fixture.read())?.pending,
  )
  const entries = await intents()
  await fixture.exchange()
  expect(await intents()).toEqual(entries)
  await fixture.reopen()
  expect(await intents()).toEqual(entries)
})

it.each(['newer', 'spawn'] as const)('rejects a held initial intent after %s', async (change) => {
  const fixture = await launch(false, true)
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  fixture.generated.mockImplementationOnce(async (_models, _input, signal) => {
    await held(gate, signal)
    return { activity: '', title: 'Stale intent', summary: 'Stale intent' }
  })
  // Hold the main request too, so the intent starts before any reply can supersede it.
  let resume!: () => void
  const main = new Promise<void>((done) => {
    resume = done
  })
  fixture.server.host.registry.install(
    defineExtension({
      ...fixture.server.host.registry.snapshot().extension('conversations')!,
      hooks: [
        ...fixture.server.host.registry.snapshot().extension('conversations')!.hooks!,
        hook(GenerationTask, {
          beforeRequest: async (_request, _api, caller) => {
            await awaitWithContext(main, caller)
            return undefined
          },
        }),
      ],
    }),
  )
  fixture.server.host.faux!.setResponses([fauxAssistantMessage('Final reply.')])
  await fixture.server.root.submit({ type: 'input', content: 'Initial goal' }, context)
  await until(() => fixture.generated.mock.calls.length === 1)
  try {
    if (change === 'newer')
      await fixture.server.root.submit({ type: 'input', content: 'Changed goal' }, context)
    else if (change === 'spawn') {
      const entries = await fixture.server.root.context(context)
      await fixture.spawn(entries.entries.find((entry) => entry.kind === 'pi.user')!.id)
    }
    release()
    await until(
      async () =>
        (await work(fixture.server.harness)).filter(
          (task) => task.record.kind === 'conversations.summary',
        ).length === 0,
    )
    const entries = await fixture.server.harness.commit(
      (tx) => tx.scanEntries({ conversationId: fixture.server.root.id }, 100),
      context,
    )
    expect(entries.items.filter((entry) => IntentSummarized.is(entry))).toEqual([])
    expect((await fixture.read())?.summary).not.toBe('Stale intent')
  } finally {
    release()
    resume()
    fixture.server.host.faux!.appendResponses([
      fauxAssistantMessage('Final reply.'),
      fauxAssistantMessage('Final reply.'),
    ])
  }
})
