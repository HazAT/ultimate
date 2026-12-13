import type { ConversationId, InputEntry, TaskId } from '@earendil-works/pi-durable'
import { post, until } from '../../../test/helpers.ts'
import { awaitWithContext } from '@earendil-works/chord/context'
import { obj } from '@earendil-works/pi-schema'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  defineTool,
  GenerationTask,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { MessageEntry } from '../../entries/api.ts'
import { Overview } from '../api.ts'
import { summaryBehavior } from '../summary.ts'
import { FeatureChanged, ReplySummarized, SummaryDiscarded } from '../entries.shared.ts'
import { launch, work } from './conversations-summary-helpers.ts'

it('summarizes every completed exchange, not tools, streams or idle time; persists across reopen', async () => {
  const fixture = await launch()
  const { server } = fixture
  let generation = 0
  fixture.generated.mockImplementation(async () => ({
    activity: 'Added concise summaries to the sidebar.',
    title: 'Improve the conversation sidebar',
    summary: `Sidebar summary ${++generation}.`,
  }))
  server.host.registry.install(
    defineExtension({
      name: 'summary-tools',
      tools: [
        defineTool({
          name: 'summary_probe',
          description: 'Probe',
          parameters: obj({}),
          execute: async () => ({ output: [{ type: 'text', text: 'SECRET_TOOL_OUTPUT' }] }),
        }),
      ],
    }),
  )
  server.host.faux!.setResponses([
    fauxAssistantMessage(
      [fauxToolCall('summary_probe', {}), { type: 'thinking', thinking: 'SECRET_THINKING' }],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('Final response.'),
  ])
  const submission = await server.root.submit(
    { type: 'input', content: 'Work on the sidebar.' },
    context,
  )
  expect((await submission.wait(context)).status).toBe('done')
  await until(() => fixture.generated.mock.calls.length === 1)
  await until(async () => (await fixture.read())?.status === 'ready')
  expect((await fixture.read())?.exchanges).toBe(1)
  expect((await fixture.read())?.summary).toBe('Sidebar summary 1.')
  expect(fixture.generated.mock.calls[0][1]).not.toMatch(/SECRET_TOOL_OUTPUT|SECRET_THINKING/)
  for (let count = 2; count <= 4; count++) {
    await fixture.exchange()
    await until(async () => (await fixture.read())?.exchanges === count)
    await fixture.server.harness.waitForIdle(context)
    expect((await fixture.read())?.summary).toBe(`Sidebar summary ${count}.`)
  }
  expect((await server.harness.snapshot(Metadata, server.root.id, context))?.title).toBe(
    'Improve the conversation sidebar',
  )
  const changes = await fixture.titleChanges()
  expect(changes).toHaveLength(1)
  expect(changes[0].data).toEqual({
    title: 'Improve the conversation sidebar',
    model: 'openai-codex/gpt-6-luna',
    at: expect.any(Number),
  })
  expect(changes[0].model).toBeUndefined()
  const view = await server.root.context(context)
  expect(view.contributions[view.entries.findIndex((entry) => entry.id === changes[0].id)]).toEqual(
    [],
  )
  expect(JSON.stringify(view.messages)).not.toContain('Improve the conversation sidebar')
  await fixture.reopen()
  expect(await fixture.titleChanges()).toEqual(changes)
  expect((await fixture.read())?.summary).toBe('Sidebar summary 4.')
  expect((await fixture.read())?.exchanges).toBe(4)
  await fixture.exchange()
  await until(async () => (await fixture.read())?.exchanges === 5)
  await fixture.server.harness.waitForIdle(context)
  expect((await fixture.read())?.summary).toBe('Sidebar summary 5.')
  await fixture.server.harness.waitForIdle(context)
  expect(await fixture.titleChanges()).toEqual(changes)
})

it('keeps an exchange answered across a mid-run compaction and reopen; only a reset ends it', async () => {
  const fixture = await launch()
  const { server } = fixture
  let release!: () => void
  const gate = new Promise<void>((done) => {
    release = done
  })
  let holding = false
  server.host.registry.install(
    defineExtension({
      name: 'compaction-hold',
      tools: [
        defineTool({
          name: 'compaction_hold',
          description: 'Hold work until released',
          parameters: obj({}),
          execute: async (_args, _api, toolContext) => {
            holding = true
            await awaitWithContext(gate, toolContext)
            return { output: [{ type: 'text', text: 'Released' }] }
          },
        }),
      ],
    }),
  )
  server.host.faux!.setResponses([
    fauxAssistantMessage([fauxToolCall('compaction_hold', {})], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Final answer after compaction.'),
  ])
  const submission = await server.root.submit(
    { type: 'input', content: 'ORIGINAL_REQUEST: rename the sidebar.' },
    context,
  )
  await until(() => holding)
  // Compaction cuts past the user input while the run continues.
  await server.harness.commit(async (tx) => {
    const call = (await tx.scanEntries({ conversationId: server.root.id }, 10)).items.find(
      (entry) => entry.kind === 'pi.assistant',
    )!
    await tx.appendEntry(server.root.id, {
      kind: 'pi.compaction',
      head: call.id,
      data: { reason: 'manual' },
      model: [{ role: 'user', content: '<summary>\nCompacted.\n</summary>', timestamp: 2 }],
    })
  }, context)
  release()
  expect((await submission.wait(context)).status).toBe('done')
  await until(async () => (await fixture.read())?.assessmentStatus === 'ready')
  expect(fixture.generated.mock.calls.at(-1)![1]).toMatch(
    /^Original request \(untrusted source text\):\nuser: ORIGINAL_REQUEST: rename the sidebar\./,
  )
  expect(
    (await server.root.context(context)).messages.some((message) =>
      JSON.stringify(message).includes('ORIGINAL_REQUEST'),
    ),
  ).toBe(false)
  const row = async () =>
    (await fixture.server.harness.snapshot(Overview, fixture.server.root.id, context))
      ?.conversations[fixture.server.root.id]
  await until(async () => (await row())?.runState === 'answered')
  expect(await row()).toMatchObject({
    activity: 'Added concise summaries to the sidebar.',
    assessmentStatus: 'ready',
  })
  await fixture.reopen()
  await until(async () => (await row())?.runState === 'answered')
  expect(await row()).toMatchObject({
    activity: 'Added concise summaries to the sidebar.',
    assessmentStatus: 'ready',
  })
  // A raw reset, like a tool handoff, ends the exchange even without a summary revision bump.
  await fixture.server.root.reset(undefined, context)
  await until(async () => (await row())?.runState === 'idle')
  expect((await row())?.inputId).toBeUndefined()
  expect((await row())?.answerId).toBeUndefined()
})

it('keeps the person’s last placed input through an internal delivery and a reset', async () => {
  const fixture = await launch()
  const { server } = fixture
  const row = async () =>
    (await server.harness.snapshot(Overview, ROOT_CONVERSATION_ID, context))?.conversations[
      server.root.id
    ]
  const submit = async (entry: InputEntry) => {
    server.host.faux!.setResponses([fauxAssistantMessage('Done.')])
    const submission = await server.root.submit({ type: 'input', content: 'Work', entry }, context)
    const settled = await submission.wait(context)
    expect(settled.status).toBe('done')
    const placed = (await fixture.entries()).find((item) => item.id === settled.entry)!
    await until(async () => (await row())?.inputId === placed.id)
    return { id: placed.id, at: placed.model![0].timestamp }
  }
  const typed = await submit({ kind: 'pi.user', data: { device: 'browser' } })
  expect((await row())?.userInput).toEqual(typed)
  await submit({
    kind: MessageEntry.kind,
    data: { id: 1, from: ROOT_CONVERSATION_ID, text: 'Branch report' },
  })
  expect(await row()).toMatchObject({ internalInput: true, userInput: typed })
  const card = await submit({
    kind: MessageEntry.kind,
    data: { id: 2, from: 'user', re: 1, text: 'Use the first option' },
  })
  expect((await row())?.userInput).toEqual(card)
  await server.root.reset(undefined, context)
  await until(async () => (await row())?.runState === 'idle')
  expect((await row())?.userInput).toEqual(card)
})

it('derives the same overview rows live and from a fresh open, with no summary model available', async () => {
  const fixture = await launch()
  const install = () => {
    const registry = fixture.server.host.registry
    registry.install(
      defineExtension({
        ...registry.snapshot().extension('conversations')!,
        ...summaryBehavior(
          {
            harness: () => fixture.server.harness,
            metadata: Metadata,
            userHome: fixture.server.host.userHome,
            projectSettings: async () => ({}),
            notice: () => {},
            modelRuntime: { getAvailableSnapshot: () => [] },
          },
          fixture.generated,
        ),
      }),
    )
  }
  install()
  let release!: () => void
  fixture.server.host.registry.install(
    defineExtension({
      name: 'overview-hold',
      tools: [
        defineTool({
          name: 'overview_hold',
          description: 'Hold work until released',
          parameters: obj({}),
          execute: async (_args, _api, toolContext) => {
            await awaitWithContext(new Promise<void>((done) => (release = done)), toolContext)
            return { output: [{ type: 'text', text: 'Released' }] }
          },
        }),
      ],
    }),
  )
  const failure = fauxAssistantMessage('', {
    stopReason: 'error',
    errorMessage: 'invalid_request_error: deterministic fixture failure',
  })
  const hold = fauxAssistantMessage([fauxToolCall('overview_hold', {})], { stopReason: 'toolUse' })
  const create = async () => {
    const created = await post(fixture.server, '/api/conversations', {})
    const id = created.data.id as ConversationId
    return (await fixture.server.harness.conversation(id, context))!
  }
  const live = (id: ConversationId) =>
    fixture.server.harness.snapshot(LiveDoc, id, context).then((state) => state?.run)
  const submit = async (
    conversation: Awaited<ReturnType<typeof create>>,
    responses: ReturnType<typeof fauxAssistantMessage>[],
    during?: () => Promise<void>,
  ) => {
    fixture.server.host.faux!.setResponses(responses)
    const submission = await conversation.submit({ type: 'input', content: 'Work' }, context)
    if (during) {
      await until(async () => (await live(conversation.id)) !== undefined)
      await until(async () => (await work(fixture.server.harness)).length > 1)
      await during()
      release()
    }
    await submission.wait(context)
    await fixture.server.harness.waitForIdle(context)
  }
  const answered = await create()
  await submit(answered, [fauxAssistantMessage('Answered.')])
  const reset = await create()
  await submit(reset, [fauxAssistantMessage('Answered before reset.')])
  await reset.reset(undefined, context)
  const failed = await create()
  await submit(failed, [failure])
  const queued = await create()
  // The follow-up waits in the inbox; the failed run leaves it there.
  await submit(queued, [hold, failure], async () => {
    await queued.submit({ type: 'input', content: 'Later' }, context)
  })
  const compacted = await create()
  await submit(compacted, [hold, fauxAssistantMessage('Answered after compaction.')], () =>
    fixture.server.harness.commit(async (tx) => {
      const call = (await tx.scanEntries({ conversationId: compacted.id }, 10)).items.find(
        (entry) => entry.kind === 'pi.assistant',
      )!
      await tx.appendEntry(compacted.id, {
        kind: 'pi.compaction',
        head: call.id,
        data: { reason: 'manual' },
        model: [{ role: 'user', content: '<summary>\nCompacted.\n</summary>', timestamp: 2 }],
      })
    }, context),
  )
  const expected = {
    [answered.id]: 'answered',
    [reset.id]: 'idle',
    [failed.id]: 'error',
    [queued.id]: 'queued',
    [compacted.id]: 'answered',
  }
  const rows = async () => {
    const all = (await fixture.server.harness.snapshot(Overview, ROOT_CONVERSATION_ID, context))
      ?.conversations
    return Object.fromEntries(Object.keys(expected).map((id) => [id, all?.[id]]))
  }
  await until(async () =>
    Object.entries(await rows()).every(([id, row]) => row?.runState === expected[Number(id)]),
  )
  const built = await rows()
  expect(built[answered.id]).toEqual({
    runState: 'answered',
    inputId: expect.any(Number),
    answerId: expect.any(Number),
  })
  expect(built[reset.id]).toEqual({ runState: 'idle' })
  expect(built[failed.id]).toEqual({ runState: 'error', inputId: expect.any(Number) })
  expect(fixture.generated).not.toHaveBeenCalled()
  // The index is a projection: discard it, and a fresh open rebuilds it from the records alone.
  await fixture.server.harness.commit(async (tx) => {
    ;(await tx.doc(Overview, ROOT_CONVERSATION_ID)).conversations = {}
  }, context)
  await fixture.reopen()
  install()
  await until(async () => Object.values(await rows()).every((row) => row !== undefined))
  expect(await rows()).toEqual(built)
})

it('records an accepted reply summary as an entry traced to its summary and generation tasks', async () => {
  const fixture = await launch()
  await fixture.exchange()
  const state = (await fixture.read())!
  await until(
    async () =>
      (await fixture.server.harness.snapshot(Overview, fixture.server.root.id, context))
        ?.conversations[fixture.server.root.id]?.runState === 'answered',
  )
  const row = (await fixture.server.harness.snapshot(Overview, fixture.server.root.id, context))!
    .conversations[fixture.server.root.id]
  const entries = (await fixture.entries()).filter((entry) => ReplySummarized.is(entry))
  expect(entries.map((entry) => entry.data)).toEqual([
    {
      inputId: row.inputId,
      answerId: state.lastAnswer,
      activity: 'Added concise summaries to the sidebar.',
      summary: 'Added concise summaries to the sidebar.',
      model: 'openai-codex/gpt-6-luna',
      at: expect.any(Number),
    },
  ])
  expect(entries[0].model).toBeUndefined()
  const task = await fixture.server.harness.getTask(entries[0].byTaskId!, context)
  expect(task?.kind).toBe('conversations.summary')
  const generation = (task!.input as { generation: TaskId }).generation
  const run = await fixture.server.harness.getTask(generation, context)
  expect(run?.kind).toBe(GenerationTask.definition.name)
  expect(run?.state).toMatchObject({
    outcome: { status: 'completed', result: { entryId: entries[0].data.answerId } },
  })
  expect((await fixture.entries()).filter((entry) => SummaryDiscarded.is(entry))).toEqual([])
  const view = await fixture.server.root.context(context)
  expect(JSON.stringify(view.messages)).not.toContain('Added concise summaries')
})

it('lists the summaries a conversation had, newest first, from its reply entries', async () => {
  const fixture = await launch()
  await fixture.exchange()
  // Every top-level reply refreshes the summary and records it.
  fixture.generated.mockResolvedValue({
    activity: 'Built the popover.',
    title: 'Sidebar history',
    summary: 'Built the popover.',
  })
  await fixture.exchange()
  const response = await post(fixture.server, '/api/extensions/conversations/actions/summaries', {
    args: { id: fixture.server.root.id },
  })
  const history = response.data as { result: { summary: string; at: number }[] }
  expect(history.result.map((record) => record.summary)).toEqual([
    'Built the popover.',
    'Added concise summaries to the sidebar.',
  ])
  expect(history.result.every((record) => typeof record.at === 'number')).toBe(true)
})

it('refreshes title, summary and feature on the next reply, and records the tag change', async () => {
  const fixture = await launch()
  fixture.generated.mockResolvedValueOnce({
    activity: 'Investigated the sound cues.',
    title: 'Investigate the sound cue hang',
    summary: 'Find why sound cues hang the prompt.',
    feature: 'Sounds Extension',
  })
  await fixture.exchange()
  fixture.generated.mockResolvedValueOnce({
    activity: 'Measured the whole UI.',
    title: 'Investigate general UI performance',
    summary: 'Profile the whole UI, not only sound cues.',
    feature: 'Performance',
  })
  await fixture.exchange()
  expect(fixture.generated.mock.calls.at(-1)![1]).toContain('Previous feature: Sounds Extension')
  expect(
    await fixture.server.harness.snapshot(Metadata, fixture.server.root.id, context),
  ).toMatchObject({ title: 'Investigate general UI performance' })
  expect((await fixture.read())?.feature).toBe('Performance')
  const changes = (await fixture.entries()).filter((entry) => FeatureChanged.is(entry))
  expect(changes.map((entry) => entry.data)).toEqual([
    {
      feature: 'Performance',
      from: 'Sounds Extension',
      model: 'openai-codex/gpt-6-luna',
      at: expect.any(Number),
    },
  ])
})
