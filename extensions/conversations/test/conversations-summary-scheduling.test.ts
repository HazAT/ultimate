import { until } from '../../../test/helpers.ts'
import { awaitWithContext } from '@earendil-works/chord/context'
import { obj } from '@earendil-works/pi-schema'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  defineTask,
  defineTool,
  GenerationTask,
  hook,
} from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Summaries, setAutomaticSummaries } from '../summary.ts'
import { IntentSummarized, ReplySummarized } from '../entries.shared.ts'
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

it('rejects a held initial intent after newer input', async () => {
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
    await fixture.server.root.submit({ type: 'input', content: 'Changed goal' }, context)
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
