import type { ConversationId } from '@earendil-works/pi-durable'
import { post, until } from '../../../test/helpers.ts'
import { awaitWithContext } from '@earendil-works/chord/context'
import { obj } from '@earendil-works/pi-schema'
import type { Models } from '@earendil-works/pi-ai'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import { defineExtension, defineTool, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Overview } from '../api.ts'
import {
  generateSummary,
  Summaries,
  summaryBehavior,
  setAutomaticSummaries,
  askSummaryModel,
  summaryInput,
} from '../summary.ts'
import { SummaryDiscarded } from '../entries.shared.ts'
import { held, launch, luna, work } from './conversations-summary-helpers.ts'

it('schedules no summary task for intent or reply once automatic summaries are off, while askSummaryModel still answers', async () => {
  const f = await launch(false, true)
  await f.server.harness.commit(async (tx) => {
    Object.assign(await tx.doc(Metadata, f.server.root.id), { title: 'Side chat' })
    await setAutomaticSummaries(tx, f.server.root.id, false)
  }, context)
  f.server.host.faux!.setResponses([fauxAssistantMessage('A finished answer.')])
  const input = await f.server.root.submit({ type: 'input', content: 'Continue.' }, context)
  expect((await input.wait(context)).status).toBe('done')
  const tasks = await f.server.harness.commit(
    (tx) => tx.scanTasks({ conversationId: f.server.root.id, kind: 'conversations.summary' }, 100),
    context,
  )
  expect(tasks.items).toEqual([])
  expect(await f.read()).toEqual({ exchanges: 0, revision: 0, automatic: false })
  expect(f.generated).not.toHaveBeenCalled()
  expect(await f.server.harness.snapshot(Metadata, f.server.root.id, context)).toMatchObject({
    title: 'Side chat',
  })
  // An explicit call is not a trigger: the flag leaves the summary model available.
  f.server.host.faux!.setResponses([fauxAssistantMessage('An explicit summary.')])
  const response = await askSummaryModel(
    f.server.host.modelRuntime,
    'Summarize.',
    'Some text.',
    AbortSignal.timeout(10_000),
    { model: { provider: 'faux', id: 'faux-1', thinking: 'off' } },
  )
  expect(response).toMatchObject({ text: 'An explicit summary.', stopReason: 'stop' })
  // Turned back on, the next exchange is summarized again.
  await f.server.harness.commit((tx) => setAutomaticSummaries(tx, f.server.root.id, true), context)
  await f.exchange()
  expect(f.generated).toHaveBeenCalledTimes(1)
  expect(await f.read()).not.toHaveProperty('automatic')
})

it('logs each accepted title change once, but not a manual rename to the generated title', async () => {
  const fixture = await launch()
  const started = Date.now()
  await fixture.exchange()
  fixture.generated.mockResolvedValue({
    activity: 'Refined the sidebar.',
    title: 'Refine the sidebar',
    summary: 'Refined the sidebar.',
  })
  for (let count = 2; count <= 4; count++) await fixture.exchange()
  const changes = await fixture.titleChanges()
  expect(changes.map((entry) => entry.data)).toEqual([
    { title: 'Refine the sidebar', model: 'openai-codex/gpt-6-luna', at: expect.any(Number) },
    {
      title: 'Improve the conversation sidebar',
      model: 'openai-codex/gpt-6-luna',
      at: expect.any(Number),
    },
  ])
  for (const entry of changes) {
    expect(entry.data.at).toBeGreaterThanOrEqual(started)
    expect(entry.data.at).toBeLessThanOrEqual(Date.now())
    expect(entry.model).toBeUndefined()
    expect(entry.byTaskId).toBeDefined()
  }
  await fixture.action('rename', 'Refine the sidebar')
  fixture.generated.mockResolvedValue({
    activity: 'Done.',
    title: 'Not accepted',
    summary: 'Done.',
  })
  for (let count = 5; count <= 7; count++) await fixture.exchange()
  expect(await fixture.titleChanges()).toEqual(changes)
  await fixture.reopen()
  expect(await fixture.titleChanges()).toEqual(changes)
})

it('keeps an explicit API title even when it equals the first input', async () => {
  const fixture = await launch()
  const text = 'This preexisting title equals the prompt.'
  const created = await post(fixture.server, '/api/conversations', { title: text })
  expect(created.status).toBe(201)
  const id = created.data.id as ConversationId
  fixture.server.host.faux!.setResponses([fauxAssistantMessage('Done.')])
  expect((await post(fixture.server, `/api/conversations/${id}/submit`, { text })).status).toBe(202)
  await until(
    async () => (await fixture.server.harness.snapshot(Summaries, id, context))?.status === 'ready',
  )
  expect(await fixture.server.harness.snapshot(Metadata, id, context)).toMatchObject({
    title: text,
  })
  await fixture.reopen()
  expect(await fixture.server.harness.snapshot(Metadata, id, context)).toMatchObject({
    title: text,
  })
  expect(await fixture.titleChanges(id)).toEqual([])
})

it('protects preexisting and in-flight manual titles, and blank rename restores automatic naming', async () => {
  const fixture = await launch()
  await fixture.server.harness.commit(async (tx) => {
    ;(await tx.doc(Metadata, fixture.server.root.id)).title = 'Existing title'
  }, context)
  await fixture.exchange()
  expect(
    (await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context))?.title,
  ).toBe('Existing title')
  await fixture.action('rename', '')
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  for (let count = 2; count <= 3; count++) await fixture.exchange()
  const changes = await fixture.titleChanges()
  expect(changes).toHaveLength(1)
  fixture.generated.mockImplementationOnce(async (_models, _input, signal) => {
    await held(gate, signal)
    return {
      activity: 'Implemented the requested sidebar changes.',
      title: 'An automatically updated title',
      summary: 'Updated summary.',
    }
  })
  fixture.server.host.faux!.setResponses([fauxAssistantMessage('Fourth answer.')])
  const fourth = await fixture.server.root.submit(
    { type: 'input', content: 'Fourth input' },
    context,
  )
  await fourth.wait(context)
  await until(async () => (await fixture.read())?.status === 'pending')
  // Background work does not keep the conversation busy or block its idle wait.
  await fixture.server.root.waitForIdle(context)
  await fixture.action('rename', 'My deliberate title')
  release()
  await until(async () => (await fixture.read())?.status === 'ready')
  expect(
    (await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context))?.title,
  ).toBe('My deliberate title')
  expect((await fixture.read())?.summary).toBe('Updated summary.')
  expect(await fixture.titleChanges()).toEqual(changes)
  await fixture.action('rename', '')
  await fixture.exchange()
  await until(async () => (await fixture.read())?.status === 'ready')
  expect(
    (await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context))?.title,
  ).toBe('Improve the conversation sidebar')
  expect(await fixture.titleChanges()).toHaveLength(2)
})

it('isolates provider errors', async () => {
  const fixture = await launch()
  fixture.generated.mockRejectedValueOnce(new Error('Provider offline'))
  fixture.generated.mockRejectedValueOnce(new Error('Provider offline'))
  await fixture.exchange()
  expect((await fixture.read())?.status).toBe('error')
  expect((await fixture.read())?.assessmentStatus).toBe('error')
  expect((await fixture.entries()).filter((entry) => SummaryDiscarded.is(entry))[0]?.data).toEqual({
    reason: 'error',
    cause: 'Provider offline',
    model: 'openai-codex/gpt-6-luna',
    at: expect.any(Number),
  })
  expect((await fixture.read())?.summary).toBeUndefined()
  expect(await fixture.titleChanges()).toEqual([])
  for (let count = 2; count <= 4; count++) await fixture.exchange()
  await until(async () => (await fixture.read())?.status === 'ready')
  expect(fixture.generated).toHaveBeenCalledTimes(4)
})

it('resumes pending reply generation after shutdown without a stuck checkpoint', async () => {
  const fixture = await launch()
  fixture.generated.mockImplementationOnce(async (_models, _input, signal) => {
    await new Promise((_done, reject) =>
      signal.addEventListener('abort', () => reject(new Error('Closed')), { once: true }),
    )
    throw new Error('Unreachable')
  })
  fixture.server.host.faux!.setResponses([fauxAssistantMessage('Done.')])
  await (
    await fixture.server.root.submit({ type: 'input', content: 'Summarize this' }, context)
  ).wait(context)
  await until(() => fixture.generated.mock.calls.length === 1)
  await fixture.reopen()
  await until(async () => (await fixture.read())?.status === 'ready')
  expect((await fixture.read())?.exchanges).toBe(1)
  expect(fixture.generated).toHaveBeenCalledTimes(2)
  const changes = await fixture.titleChanges()
  expect(changes).toHaveLength(1)
  await fixture.reopen()
  expect(await fixture.titleChanges()).toEqual(changes)
})

it.each(['none', 'legacy'])(
  'skips summaries and assessments when the chosen Codex Luna is unavailable (%s)',
  async (available) => {
    const fixture = await launch()
    const server = fixture.server
    const existing = server.host.registry.snapshot().extension('conversations')!
    const models =
      available === 'none'
        ? []
        : server.host.modelRuntime
            .getModels()
            .filter((model) => model.provider === 'openai' && model.id === 'gpt-6-luna')
    expect(models).toHaveLength(available === 'none' ? 0 : 1)
    server.host.registry.install(
      defineExtension({
        ...existing,
        ...summaryBehavior(
          {
            harness: () => server.harness,
            metadata: Metadata,
            userHome: server.host.userHome,
            // Chosen explicitly: only the default falls back to another available model.
            projectSettings: async () => ({ summaryModel: 'openai-codex/gpt-6-luna:medium' }),
            notice: () => {},
            modelRuntime: { getAvailableSnapshot: () => models },
          },
          fixture.generated,
        ),
      }),
    )
    server.host.faux!.setResponses([fauxAssistantMessage('Done.')])
    await (await server.root.submit({ type: 'input', content: 'Work' }, context)).wait(context)
    await server.harness.waitForIdle(context)
    expect(fixture.generated).not.toHaveBeenCalled()
    expect(await fixture.titleChanges()).toEqual([])
    expect(await work(server.harness)).toHaveLength(0)
    expect((await fixture.read())?.status).toBeUndefined()
    expect((await fixture.read())?.assessmentStatus).toBeUndefined()
    expect((await fixture.read())?.exchanges ?? 0).toBe(0)
    expect(
      (await server.harness.snapshot(Overview, server.root.id, context))?.conversations[
        server.root.id
      ]?.assessmentStatus,
    ).toBeUndefined()
  },
)

it('keeps whole characters when capping the previous summary and the recent transcript', () => {
  const prefix = 'a'.repeat(419)
  const recent = 'b'.repeat(2391)
  const input = summaryInput(
    ['😀'.repeat(100), ...Array<string>(5).fill(recent)].map((content) => ({
      role: 'user' as const,
      content,
      timestamp: 0,
    })),
    `${prefix}😀`,
  )
  const [previous, , transcript] = input.split('\n\n', 3)
  expect([previous, transcript]).toEqual([`Previous summary: ${prefix}`, '😀😀'])
})

it.each([
  ['  Conversation\n sidebar\t rendering extra words  ', 'Conversation sidebar rendering'],
  ['ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890 extra words', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'],
  ['Conversation-specific Rendering UI', 'Conversation-specific Rendering'],
  [`${'a'.repeat(31)}😀 title`, 'a'.repeat(31)],
  ['', undefined],
  [' \n\t ', undefined],
  [null, undefined],
  [42, undefined],
  [undefined, undefined],
])('normalizes feature labels without rejecting summaries: %j', async (feature, expected) => {
  const result = await generateSummary(
    {} as Models,
    'Request',
    new AbortController().signal,
    true,
    {
      model: luna,
      response: {
        provider: luna.provider,
        model: luna.id,
        stopReason: 'stop',
        text: JSON.stringify({ title: 'Title', summary: 'Summary', feature }),
      },
    },
    'intent',
  )
  expect(result).toEqual({
    activity: '',
    title: 'Title',
    summary: 'Summary',
    ...(expected ? { feature: expected } : {}),
  })
})

it.each(['answers', 'fails'] as const)(
  'follows an older follow-up delivered after a newer steer when it %s, live and after reopen',
  async (outcome) => {
    const fixture = await launch()
    const { server } = fixture
    let release!: () => void
    let holding = false
    server.host.registry.install(
      defineExtension({
        name: 'order-hold',
        tools: [
          defineTool({
            name: 'order_hold',
            description: 'Hold work until released',
            parameters: obj({}),
            execute: async (_args, _api, toolContext) => {
              holding = true
              await awaitWithContext(new Promise<void>((done) => (release = done)), toolContext)
              return { output: [{ type: 'text', text: 'Released' }] }
            },
          }),
        ],
      }),
    )
    server.host.faux!.setResponses([
      fauxAssistantMessage([fauxToolCall('order_hold', {})], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Steered answer.'),
      outcome === 'answers'
        ? fauxAssistantMessage('Follow-up answer.')
        : fauxAssistantMessage('', {
            stopReason: 'error',
            errorMessage: 'invalid_request_error: deterministic fixture failure',
          }),
    ])
    const first = await server.root.submit({ type: 'input', content: 'Start' }, context)
    await until(() => holding)
    const followUp = await server.root.submit({ type: 'input', content: 'Follow up' }, context)
    const steer = await server.root.submit(
      { type: 'input', content: 'Steer', whenBusy: 'steer' },
      context,
    )
    release()
    await first.wait(context)
    const later = await followUp.wait(context)
    const steered = await steer.wait(context)
    await server.harness.waitForIdle(context)
    // The newer steer joined the first run; the older follow-up was placed after it.
    expect(steer.id).toBeGreaterThan(followUp.id)
    expect(steered.status).toBe('done')
    expect(later.entry).toBeGreaterThan(steered.entry!)
    expect(later.status).toBe(outcome === 'answers' ? 'done' : 'unanswered')
    const row = async () =>
      (await fixture.server.harness.snapshot(Overview, fixture.server.root.id, context))
        ?.conversations[fixture.server.root.id]
    const want =
      outcome === 'answers'
        ? {
            runState: 'answered',
            inputId: later.entry,
            answerId: later.answer,
            activity: 'Added concise summaries to the sidebar.',
            assessmentStatus: 'ready',
          }
        : { runState: 'error', inputId: later.entry }
    const expected = async () => {
      await until(async () => (await row())?.runState === want.runState)
      expect(await row()).toMatchObject(want)
    }
    await until(async () =>
      (await work(fixture.server.harness)).every(
        (task) => task.record.kind !== 'conversations.summary',
      ),
    )
    await expected()
    await fixture.server.harness.commit(async (tx) => {
      ;(await tx.doc(Overview, ROOT_CONVERSATION_ID)).conversations = {}
    }, context)
    await fixture.reopen()
    await expected()
  },
)

it('separates multiple assistant text blocks with newlines in askSummaryModel instead of gluing words together', async () => {
  const f = await launch(false, true)
  f.server.host.faux!.setResponses([
    fauxAssistantMessage([
      { type: 'text', text: 'Tracing v2 migrations and legacy automation-event handling' },
      { type: 'text', text: 'Tracing v2 migrations and legacy automation-event handling' },
    ]),
  ])
  const response = await askSummaryModel(
    f.server.host.modelRuntime,
    'Summarize.',
    'Some text.',
    AbortSignal.timeout(10_000),
    { model: { provider: 'faux', id: 'faux-1', thinking: 'off' } },
  )
  expect(response.text).toBe(
    'Tracing v2 migrations and legacy automation-event handling\nTracing v2 migrations and legacy automation-event handling',
  )
})
