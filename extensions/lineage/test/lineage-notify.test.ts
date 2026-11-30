import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { leaveNote, Notified } from '../server.ts'
import { Messages } from '../../messages/api.ts'
import { Subagents } from '../../subagents/api.ts'
import { isOpen } from '../../../lib/message-state.shared.ts'
import { context } from '../../../server/harness.ts'
import { until } from '../../../test/helpers.ts'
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
  await ask(server, other.id, 'Done already')
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await until(async () => (await kinds(server, ROOT_CONVERSATION_ID)).includes('lineage.note'))
  await until(async () => (await pendingNotifies(server)).length === 0)
  const view = await server.root.context(context)
  const note = view.entries.at(-1)!
  expect(note.kind).toBe('lineage.note')
  expect(note.data).toEqual({
    text: 'echo Done already',
    from: other.id,
    source: 'finished',
    title: 'Done already',
  })
  expect(
    (await server.harness.snapshot(LiveDoc, ROOT_CONVERSATION_ID, context))?.run,
  ).toBeUndefined()
})

it('re-armed on an idle target, waits for its next answer instead of repeating one', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, other.id, 'First')
  const finished = async () =>
    (await server.root.context(context)).entries.filter(
      (entry) => entry.kind === 'lineage.finished' || entry.kind === 'lineage.note',
    )
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await until(async () => (await pendingNotifies(server)).length === 0)
  await server.root.waitForIdle(context)
  expect((await finished()).map((entry) => entry.data)).toEqual([
    { from: other.id, title: 'First', text: 'echo First' },
  ])

  // Both modes stay pending while the target is idle with the answer already delivered.
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await server.root.waitForIdle(context)
  expect(await pendingNotifies(server)).toHaveLength(1)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await server.root.waitForIdle(context)
  expect(await pendingNotifies(server)).toHaveLength(1)
  expect(await finished()).toHaveLength(1)

  await ask(server, other.id, 'Second')
  await until(async () => (await pendingNotifies(server)).length === 0)
  const delivered = await finished()
  expect(delivered).toHaveLength(2)
  expect(delivered[1].kind).toBe('lineage.note')
  expect(delivered[1].data).toMatchObject({ from: other.id, text: 'echo Second' })
})

it('does not repeat an answer the caller already received as a reply', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(
    server,
    ROOT_CONVERSATION_ID,
    `SEND ${JSON.stringify({ to: `#${other.id}`, text: 'Dry run' })}`,
  )
  await until(async () => (await kinds(server, ROOT_CONVERSATION_ID)).includes('board.reply'))
  await other.waitForIdle(context)
  await server.root.waitForIdle(context)

  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await server.root.waitForIdle(context)
  expect(await kinds(server, ROOT_CONVERSATION_ID)).not.toContain('lineage.finished')
  expect(await pendingNotifies(server)).toHaveLength(1)

  // Its next answer is new to the caller: that one is delivered.
  await ask(server, other.id, 'Published')
  await until(async () => (await pendingNotifies(server)).length === 0)
  const finished = (await server.root.context(context)).entries.filter(
    (entry) => entry.kind === 'lineage.finished',
  )
  expect(finished.map((entry) => entry.data)).toEqual([
    { from: other.id, title: expect.any(String), text: 'echo Published' },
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

it('waits while the target is idle only because its own subagent still works', async () => {
  // A branch answered "my subagent is still running" and went idle; notify on it fired at once with that answer.
  const { server, release } = await notifyFixture()
  const other = await second(server)
  const start = {
    action: 'start',
    label: 'reviewer',
    task: 'HOLD',
    tools: ['read'],
    background: true,
  }
  await ask(server, other.id, `CALLS ${JSON.stringify([['subagent', start]])}`)
  await other.waitForIdle(context)
  const finished = async () =>
    (await server.root.context(context)).entries.filter(
      (entry) => entry.kind === 'lineage.finished',
    )

  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await server.root.waitForIdle(context)
  expect(await finished()).toHaveLength(0)
  expect(await pendingNotifies(server)).toHaveLength(1)

  release()
  await until(async () => (await pendingNotifies(server)).length === 0)
  expect((await finished()).map((entry) => entry.data)).toEqual([
    { from: other.id, title: expect.any(String), text: expect.stringContaining('echo HOLD') },
  ])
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

it('a replacing notify finds the delivery its aborted predecessor made before recording it', async () => {
  const { server } = await notifyFixture()
  const other = await second(server)
  await ask(server, other.id, 'Once')
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id })}`)
  await until(async () => (await pendingNotifies(server)).length === 0)
  await server.root.waitForIdle(context)
  // As if the re-arm aborted the task after its submit and before its record.
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Notified, ROOT_CONVERSATION_ID)).answers = {}
  }, context)
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  await until(async () => (await pendingNotifies(server)).length === 0)
  const entries = await kinds(server, ROOT_CONVERSATION_ID)
  expect(entries.filter((kind) => kind === 'lineage.finished')).toHaveLength(1)
  expect(entries).not.toContain('lineage.note')
  expect(
    (await server.harness.snapshot(Notified, ROOT_CONVERSATION_ID, context))?.answers[other.id],
  ).toBeGreaterThan(0)
})

it('a deliver resumed after a restart finds the note it left under its task id', async () => {
  const { server, home } = await notifyFixture()
  const other = await second(server)
  await (await server.harness.conversation(other.id, context))!.submit(
    { type: 'input', content: 'HOLD' },
    context,
  )
  await ask(server, ROOT_CONVERSATION_ID, `NOTIFY ${JSON.stringify({ id: other.id, wake: false })}`)
  const [task] = await pendingNotifies(server)
  // The code before answer-keyed ids left its note under the task id, then the process stopped.
  await leaveNote({ harness: () => server.harness }, ROOT_CONVERSATION_ID, 'Old answer', {
    from: other.id,
    source: 'finished',
    requestId: `lineage:notify:${other.id}:${task.id}`,
  })
  await server.close()
  servers.splice(servers.indexOf(server), 1)
  const database = new DatabaseSync(join(home, 'state.sqlite'))
  const record = JSON.parse(
    (database.prepare('SELECT record FROM tasks WHERE id = ?').get(task.id) as { record: string })
      .record,
  )
  record.state = {
    status: 'pending',
    checkpoint: { phase: 'deliver', text: 'Old answer', answer: 1 },
  }
  database
    .prepare("UPDATE tasks SET status = 'pending', record = ? WHERE id = ?")
    .run(JSON.stringify(record), task.id)
  database.close()

  const { server: reopened, release } = await notifyFixture(home)
  release()
  await until(async () => (await pendingNotifies(reopened)).length === 0)
  const entries = await kinds(reopened, ROOT_CONVERSATION_ID)
  expect(entries.filter((kind) => kind === 'lineage.note')).toHaveLength(1)
  expect(
    (await reopened.harness.snapshot(Notified, ROOT_CONVERSATION_ID, context))?.answers[other.id],
  ).toBe(1)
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
  expect(pending.map((task) => task.input)).toEqual([{ target: other.id, wake: false }])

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
    expect(pending.map((task) => task.input)).toEqual([{ target: other.id, wake: false }])
    expect((await server.harness.snapshot(LiveDoc, other.id, context))?.run).toBeDefined()
  } finally {
    run.resolve()
    unrelated.resolve()
  }
})
