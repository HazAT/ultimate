import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { Messages } from '../../messages/api.ts'
import { Subagents } from '../../subagents/api.ts'
import { isOpen } from '../../../lib/message-state.shared.ts'
import { context } from '../../../server/harness.ts'
import { until } from '../../../test/helpers.ts'
import { UiState } from '../../../shared/ui-state.ts'
import {
  ask,
  branchFrom,
  fixture,
  kinds,
  notifyFixture,
  pendingNotifies,
  second,
  servers,
  textOf,
} from './lineage-fixture.ts'

it('wakes the caller once when the conversation it waits on finishes', async () => {
  const { server, release } = await notifyFixture()
  const other = await second(server)
  const held = (await server.harness.conversation(other.id, context))!.submit(
    { type: 'input', content: 'HOLD' },
    context,
  )
  await held
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  expect(await pendingNotifies(server)).toHaveLength(1)
  expect(await kinds(server, ROOT_CONVERSATION_ID)).not.toContain('lineage.finished')
  release()
  await until(async () => (await pendingNotifies(server)).length === 0)
  await server.root.waitForIdle(context)
  const view = await server.root.context(context)
  const finished = view.entries.filter((entry) => entry.kind === 'lineage.finished')
  expect(finished).toHaveLength(1)
  expect(finished[0].data).toEqual({ from: other.id, title: 'HOLD', text: 'echo HOLD' })
  expect(textOf(finished[0].model?.[0]?.content)).toBe(
    `#${other.id} finished · HOLD\n\nIts last answer:\necho HOLD`,
  )
  // The delivery started a run that answered it.
  expect(view.entries.at(-1)!.kind).toBe('pi.assistant')
  expect(textOf(view.entries.at(-1)!.model?.[0]?.content)).toContain(`#${other.id} finished`)
})

it('leaves a note without waking the caller when wake is false', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await ask(server, other.id, 'Done')
  await until(async () => (await pendingNotifies(server)).length === 0)
  const view = await server.root.context(context)
  const note = view.entries.at(-1)!
  expect(note.kind).toBe('lineage.note')
  expect(note.data).toEqual({
    text: 'echo Done',
    from: other.id,
    source: 'finished',
    title: 'Done',
  })
  expect(
    (await server.harness.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context))?.run,
  ).toBeUndefined()
})

it('on an idle target, waits for its next answer and delivers it once', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, other.id, 'First')
  const finished = async () =>
    (await server.root.context(context)).entries.filter(
      (entry) => entry.kind === 'lineage.finished' || entry.kind === 'lineage.note',
    )
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await server.root.waitForIdle(context)
  expect(await pendingNotifies(server)).toHaveLength(1)
  expect(await finished()).toEqual([])

  await ask(server, other.id, 'Second')
  await until(async () => (await pendingNotifies(server)).length === 0)
  await ask(server, other.id, 'Third')
  await server.harness.waitForIdle(context)
  const delivered = await finished()
  expect(delivered.map((entry) => [entry.kind, entry.data])).toEqual([
    ['lineage.note', { from: other.id, text: 'echo Second', source: 'finished', title: 'First' }],
  ])
})

it('does not repeat an answer the caller already received as a subagent report', async () => {
  const { server, release } = await notifyFixture()
  const start = {
    action: 'start',
    label: 'reviewer',
    task: 'First',
    tools: ['read'],
    background: true,
  }
  await ask(server, ROOT_CONVERSATION_ID, `CALLS ${JSON.stringify([['subagent', start]])}`)
  const reports = async () =>
    (await server.root.context(context)).entries.filter(
      (entry) => entry.kind === 'subagents.report',
    )
  await until(async () => (await reports()).length === 1)
  await server.root.waitForIdle(context)
  const child = ((await reports())[0].data as { sender: ConversationId }).sender

  const message = { action: 'message', id: child, text: 'HOLD' }
  await ask(
    server,
    ROOT_CONVERSATION_ID,
    `CALLS ${JSON.stringify([
      ['subagent', message],
      ['notify', { id: child }],
    ])}`,
  )
  await server.root.waitForIdle(context)
  expect(await pendingNotifies(server)).toEqual([])
  expect(await kinds(server, ROOT_CONVERSATION_ID)).not.toContain('lineage.finished')

  release()
  await until(async () => (await reports()).length === 2)
  await server.root.waitForIdle(context)
  expect((await reports())[1].data).toMatchObject({
    sender: child,
    body: expect.stringContaining('echo HOLD'),
  })
  expect(await kinds(server, ROOT_CONVERSATION_ID)).not.toContain('lineage.finished')
})

it("returns a parent's message to its own subagent once, as the subagent's report", async () => {
  // #1283231 got its designer's answer twice: as a board.reply to message 833, steered into the designer's running
  // run, and as the report of that run (entries 1285162 and 1285178).
  const { server, release } = await notifyFixture()
  const start = {
    action: 'start',
    label: 'designer',
    task: 'HOLD',
    tools: ['read'],
    background: true,
  }
  await ask(server, ROOT_CONVERSATION_ID, `CALLS ${JSON.stringify([['subagent', start]])}`)
  const childOf = async () =>
    Object.values(
      (await server.harness.snapshot(Subagents, ROOT_CONVERSATION_ID, context))?.agents ?? {},
    )[0]?.conversationId
  await until(async () => (await childOf()) !== undefined)
  const child = await childOf()
  await until(
    async () => (await server.harness.snapshot(LiveDoc, child, context))?.run !== undefined,
  )
  await server.root.waitForIdle(context)
  const answers = async () =>
    (await server.root.context(context)).entries.filter(
      (entry) => entry.kind === 'subagents.report' || entry.kind === 'board.reply',
    )
  const log = async () =>
    (await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))!.messages

  const carrying = async (text: string) =>
    (await answers()).filter((entry) =>
      JSON.stringify(entry.data).includes(`Message from #1:\\n${text}`),
    )
  await ask(
    server,
    ROOT_CONVERSATION_ID,
    `SEND ${JSON.stringify({ to: `#${child}`, text: 'Busy' })}`,
  )
  release()
  await until(async () => (await carrying('Busy')).length > 0)
  await server.harness.waitForIdle(context)
  await ask(
    server,
    ROOT_CONVERSATION_ID,
    `SEND ${JSON.stringify({ to: `#${child}`, text: 'Idle' })}`,
  )
  await until(async () => (await carrying('Idle')).length > 0)
  await server.harness.waitForIdle(context)

  for (const text of ['Busy', 'Idle'])
    expect((await carrying(text)).map((entry) => entry.kind)).toEqual(['subagents.report'])
  expect((await answers()).map((entry) => entry.kind)).not.toContain('board.reply')
  // Nothing waits on either message: neither is open, and each holds the answer that was reported.
  const sent = (await log()).filter((message) => message.from === ROOT_CONVERSATION_ID)
  expect(
    sent.map((message) => [message.text, isOpen(message), message.answer !== undefined]),
  ).toEqual([
    ['Busy', false, true],
    ['Idle', false, true],
  ])
})

it('keeps one pending notify per target and delivers it once across a reopen', async () => {
  const { server, home } = await notifyFixture()
  const other = await second(server)
  await (await server.harness.conversation(other.id, context))!.submit(
    { type: 'input', content: 'HOLD' },
    context,
  )
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  const pending = await pendingNotifies(server)
  expect(pending.map((task) => task.input)).toMatchObject([{ target: other.id, wake: false }])

  await server.close()
  servers.splice(servers.indexOf(server), 1)
  const { server: reopened, release } = await notifyFixture(home)
  expect(await pendingNotifies(reopened)).toHaveLength(1)
  release()
  await until(async () => (await pendingNotifies(reopened)).length === 0)
  await reopened.root.waitForIdle(context)
  const entries = await kinds(reopened, ROOT_CONVERSATION_ID)
  expect(entries.filter((kind) => kind === 'lineage.note')).toHaveLength(1)
  expect(entries).not.toContain('lineage.finished')
})

it('notifies after the branch’s run without waiting for the branch’s own pending notify', async () => {
  const { server } = await fixture()
  const other = await second(server)
  const run = Promise.withResolvers<void>()
  const unrelated = Promise.withResolvers<void>()
  const runStarted = Promise.withResolvers<void>()
  const otherStarted = Promise.withResolvers<void>()
  const intent = `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`
  const route: FauxResponseFactory = async (transcript) => {
    server.host.faux!.appendResponses([route])
    // A system prompt that changed since the last run follows the history the branch inherited.
    const last = transcript.messages.findLast((message) => message.role !== 'system')!
    const text = textOf(last.content)
    if (last.role === 'toolResult') return fauxAssistantMessage('Branch run finished')
    if (text === 'HOLD') {
      otherStarted.resolve()
      await unrelated.promise
    }
    if (text === intent) {
      runStarted.resolve()
      await run.promise
    }
    if (text.startsWith('NOTIFY '))
      return fauxAssistantMessage([fauxToolCall('notify', JSON.parse(text.slice(7)))], {
        stopReason: 'toolUse',
      })
    return fauxAssistantMessage(`echo ${text}`)
  }
  server.host.faux!.setResponses([route])
  try {
    await other.submit({ type: 'input', content: 'HOLD' }, context)
    await otherStarted.promise
    await ask(server, server.root.id, 'An idea.')
    const target = await branchFrom(server, { from: 1, prompt: intent })
    await ask(server, server.root.id, `NOTIFY ${JSON.stringify({ id: target, wake: false })}`)
    await runStarted.promise
    expect(await pendingNotifies(server)).toHaveLength(1)
    expect(await kinds(server, server.root.id)).not.toContain('lineage.note')
    run.resolve()
    await until(async () => (await pendingNotifies(server)).length === 0)
    const notes = (await server.root.context(context)).entries.filter(
      (entry) => entry.kind === 'lineage.note',
    )
    expect(notes).toHaveLength(1)
    expect(notes[0].data).toMatchObject({ from: target, text: 'Branch run finished' })
    const pending = await server.harness.commit(
      async (tx) =>
        (await tx.scanTasks({ conversationId: target, kind: 'lineage.notify' }, 50)).items.filter(
          (task) => task.state.status !== 'terminal',
        ),
      context,
    )
    expect(pending.map((task) => task.input)).toMatchObject([{ target: other.id, wake: false }])
    expect((await server.harness.snapshot(LiveDoc, other.id, context))?.run).toBeDefined()
  } finally {
    run.resolve()
    unrelated.resolve()
  }
})

it('a run stopped after a tool call does not use up the notify', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await server.harness.commit(async (tx) => {
    await tx.appendEntry(other.id, {
      kind: 'pi.assistant',
      model: [
        fauxAssistantMessage([fauxToolCall('read', { path: 'x' })], { stopReason: 'toolUse' }),
      ],
    })
  }, context)
  await (await server.harness.conversation(other.id, context))!.waitForIdle(context)
  await server.harness.waitForIdle(context)
  expect(await pendingNotifies(server)).toHaveLength(1)
  await ask(server, other.id, 'Answer')
  await until(async () => (await pendingNotifies(server)).length === 0)
  const notes = (await server.root.context(context)).entries.filter(
    (entry) => entry.kind === 'lineage.note',
  )
  expect(notes.map((entry) => (entry.data as { text: string }).text)).toEqual(['echo Answer'])
})

it('delivers an answer cut off at the output limit', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await server.harness.commit(async (tx) => {
    await tx.appendEntry(other.id, {
      kind: 'pi.assistant',
      model: [fauxAssistantMessage('Long answer', { stopReason: 'length' })],
    })
  }, context)
  await until(async () => (await pendingNotifies(server)).length === 0)
  const notes = (await server.root.context(context)).entries.filter(
    (entry) => entry.kind === 'lineage.note',
  )
  expect(notes.map((entry) => (entry.data as { text: string }).text)).toEqual(['Long answer'])
})

const conclude = (
  server: Awaited<ReturnType<typeof notifyFixture>>['server'],
  id: ConversationId,
) =>
  server.harness.commit(async (tx) => {
    ;(await tx.doc(UiState, ROOT_CONVERSATION_ID))['ext.conversations.concluded'] = [id]
  }, context)

it('refuses a notify on a concluded conversation', async () => {
  // ultimate-eval ym6a: #185 notified on #151 after #151 had landed and been concluded; the notify never fired.
  const { server } = await notifyFixture()
  const other = await second(server)
  await conclude(server, other.id)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  expect(await pendingNotifies(server)).toEqual([])
  const answer = (await server.root.context(context)).entries.at(-1)!
  expect(textOf(answer.model?.[0]?.content)).toContain(
    `#${other.id} is concluded, so it will never answer again; read its last answer with codemode \`ultimate.entries(${other.id})\` instead.`,
  )
})

it('settles a pending notify once when its target is concluded without a new answer', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  expect(await pendingNotifies(server)).toHaveLength(1)
  await conclude(server, other.id)
  await until(async () => (await pendingNotifies(server)).length === 0)
  await server.harness.waitForIdle(context)
  const notes = (await server.root.context(context)).entries.filter(
    (entry) => entry.kind === 'lineage.note',
  )
  expect(notes.map((entry) => entry.data)).toEqual([
    {
      from: other.id,
      text: `#${other.id} was concluded without a new answer, so it will never answer again; read its last answer with codemode \`ultimate.entries(${other.id})\` instead.`,
    },
  ])
  expect(await kinds(server, ROOT_CONVERSATION_ID)).not.toContain('lineage.finished')
})
