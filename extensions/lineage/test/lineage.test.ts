import type { ConversationId, EntryRecord } from '@earendil-works/pi-durable'
import { LiveDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import { onCommit } from '../../../lib/commits.ts'
import { Branch, Branched } from '../api.ts'
import { Plan, Started } from '../../plan/server.ts'
import { Summaries } from '../../conversations/summary.ts'
import { Standing } from '../../subagents/api.ts'
import { defineExtension } from '@earendil-works/pi-durable'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { emit, EventLog } from '../../../server/events.ts'
import type { HistoryResponse } from '../../../shared/protocol.ts'
import { until } from '../../../test/helpers.ts'
import {
  ask,
  branchFrom,
  fixture,
  image,
  kinds,
  said,
  second,
  section,
  servers,
  settled,
  textOf,
} from './lineage-fixture.ts'
import type { Server } from './lineage-fixture.ts'

it('branches a conversation: its context up to the fork point, then its prompt, and a marker in the source', async () => {
  const { server, requests } = await fixture()
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Plan, server.root.id)).epics.E1 = {
      key: 'E1',
      title: 'Root work',
      body: 'Body',
      status: 'in_progress',
      tasks: {},
    }
  }, context)
  const source = await second(server)
  await ask(server, source.id, 'We decided on blue buttons')
  const publications: import('@earendil-works/pi-durable').CommitPublication[] = []
  const stop = onCommit(server.harness, (publication) => publications.push(publication))
  const first = await branchFrom(server, {
    from: source.id,
    prompt: 'Add notes between conversations',
  })
  stop()
  const creation = publications.find((publication) =>
    publication.changes.some(
      (change) => change.type === 'conversation' && change.value.id === first,
    ),
  )!
  expect(
    creation.changes.find(
      (change) =>
        change.type === 'document' &&
        change.conversationId === first &&
        change.record.kind === Metadata.definition.kind,
    ),
  ).toMatchObject({ value: { title: 'Add notes between conversations' } })
  // The creation commit carries the `lineage.branched` event; conversations and plan react to it.
  expect(
    creation.changes.some(
      (change) => change.type === 'entry' && change.value.kind === Branched.kind,
    ),
  ).toBe(true)
  await settled(server, first)
  expect((await server.harness.snapshot(Summaries, first, context))?.generatedTitle).toBe(
    'Add notes between conversations',
  )
  expect((await server.harness.snapshot(Plan, first, context))?.epics).toEqual({})

  // The branch reads its source's context as it was at the fork, then its prompt with the image once.
  const at = (await server.harness.snapshot(Branch, first, context))!.branch!.at
  expect((await server.harness.snapshot(Branch, first, context))?.branch).toEqual({
    from: source.id,
    at,
    intent: 'Add notes between conversations',
  })
  const later = await branchFrom(server, {
    from: source.id,
    prompt: 'Look at this',
    images: [{ data: image.data, mimeType: image.mimeType }],
  })
  await settled(server, later)
  const request = requests.find(
    (messages) =>
      textOf(messages.findLast((message) => message.role === 'user')?.content) === 'Look at this',
  )!
  expect(said(request).map(([, text]) => text)).toEqual([
    `You are conversation #${source.id}.`,
    'We decided on blue buttons',
    'echo We decided on blue buttons',
    `You are conversation #${later}.`,
    'Look at this',
  ])
  expect(request.findLast((message) => message.role === 'user')!.content).toEqual([
    { type: 'text', text: 'Look at this' },
    image,
  ])

  // The source keeps display-only markers its model never sees, with the image count but not the image.
  const markers = (
    await (await server.harness.conversation(source.id, context))!.context(context)
  ).entries.filter((entry) => entry.kind === 'lineage.branched')
  expect(markers.map((entry) => [entry.data, entry.model])).toEqual([
    [{ branch: first, at, intent: 'Add notes between conversations' }, undefined],
    [{ branch: later, at: markers[0].id, intent: 'Look at this', images: 1 }, undefined],
  ])

  // History pages from the branch back into the entries it inherited.
  const view = await (await server.harness.conversation(later, context))!.context(context)
  const history = (await (
    await fetch(
      `${server.url}/api/conversations/${later}/history?before=${view.entries.at(-1)!.id}`,
    )
  ).json()) as HistoryResponse
  expect(
    history.entries.some(
      (entry: EntryRecord) => entry.conversationId === source.id && entry.id === at,
    ),
  ).toBe(true)

  // A branch learns where its context comes from; other conversations get no section.
  expect(await section(server, first)).toContain(
    `Branched from #${source.id} at entry ${at} for: Add notes between conversations\nYour context up to here is #${source.id}'s`,
  )
  expect(await section(server, source.id)).toBeUndefined()
})

const rootWork = {
  key: 'E1',
  title: 'Root work',
  body: 'Body',
  status: 'in_progress' as const,
  tasks: {},
}

it('empties a branch plan in the commit that places its first input, with no reaction to wait for', async () => {
  const { server, requests } = await fixture()
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Plan, server.root.id)).epics.E1 = rootWork
  }, context)
  // Without its prompt delivered, nothing has emptied the plan the branch forked with.
  const id = await branchFrom(server, { from: 1, prompt: 'Later work', deliver: false })
  expect(Object.keys((await server.harness.snapshot(Plan, id, context))!.epics)).toEqual(['E1'])
  const conversation = (await server.harness.conversation(id, context))!
  await conversation.submit({ type: 'input', content: 'Start now' }, context)
  await settled(server, id)
  expect(requests).toHaveLength(1)
  expect(JSON.stringify(requests[0])).not.toContain('Root work')
  expect((await kinds(server, id)).filter((kind) => kind === 'plan.note')).toHaveLength(1)
  expect((await server.harness.snapshot(Plan, id, context))?.epics).toEqual({})
  expect(
    Object.keys((await server.harness.snapshot(Plan, server.root.id, context))!.epics),
  ).toEqual(['E1'])
})

it('tells a branch of a branch that its inherited plan note is not its own', async () => {
  const { server, requests } = await fixture()
  const parent = await branchFrom(server, { from: 1, prompt: 'Parent work' })
  await settled(server, parent)
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Plan, parent)).epics.E1 = rootWork
  }, context)
  await (
    await (await server.harness.conversation(parent, context))!.submit(
      { type: 'input', content: 'Go on' },
      context,
    )
  ).wait(context)
  await settled(server, parent)
  expect(await kinds(server, parent)).toContain('plan.note')
  const child = await branchFrom(server, { from: parent, prompt: 'Child work' })
  await settled(server, child)
  expect((await server.harness.snapshot(Plan, child, context))?.epics).toEqual({})
  const texts = requests.at(-1)!.map((message) => textOf(message.content))
  const inherited = texts.findIndex((text) => text.includes('<plan>\nE1 in_progress Root work'))
  const clearing = texts.findIndex((text) => text.includes('This branch starts with an empty plan'))
  expect(inherited).toBeGreaterThan(-1)
  expect(clearing).toBeGreaterThan(inherited)
  expect((await kinds(server, child)).filter((kind) => kind === 'plan.note')).toHaveLength(2)
})

it('keeps the plan of a branch that answered before its plan was marked started', async () => {
  const { server } = await fixture()
  const id = await branchFrom(server, { from: 1, prompt: 'Polish the sidebar' })
  await settled(server, id)
  // As a branch made before the plan hook: its own ledger, and no started marker.
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Plan, id)).epics.E1 = { ...rootWork, title: 'Own work' }
    delete (await tx.doc(Started, id)).started
  }, context)
  const conversation = (await server.harness.conversation(id, context))!
  await conversation.submit({ type: 'input', content: 'Go on' }, context)
  await settled(server, id)
  expect(Object.keys((await server.harness.snapshot(Plan, id, context))!.epics)).toEqual(['E1'])
  expect((await server.harness.snapshot(Started, id, context))?.started).toBe(true)
})

it('a late branched reaction leaves the title a branch chose since', async () => {
  const { server } = await fixture()
  const id = await branchFrom(server, { from: 1, prompt: 'Polish the sidebar' })
  await settled(server, id)
  await server.harness.commit(async (tx) => {
    delete (await tx.doc(Summaries, id)).generatedTitle
    ;(await tx.doc(Metadata, id)).title = 'Renamed sidebar'
  }, context)
  // As if the reaction came late: lineage's naming runs now, after the rename.
  const at = (await server.harness.snapshot(Branch, id, context))!.branch!.at
  const late = await server.harness.commit(
    (tx) => emit(tx, Branched, { id, from: 1 as ConversationId, at, intent: 'Polish the sidebar' }),
    context,
  )
  await until(
    async () =>
      (await server.harness.snapshot(EventLog, ROOT_CONVERSATION_ID, context))!.cursors[
        'lineage/named'
      ] >= late.id,
  )
  expect((await server.harness.snapshot(Summaries, id, context))?.generatedTitle).toBeUndefined()
  expect((await server.harness.snapshot(Metadata, id, context))?.title).toBe('Renamed sidebar')
})

it('a given title names the branch until a summary renames it', async () => {
  const { server } = await fixture()
  const prompt =
    `Size: small, clear change.\n\n${'Every detail of the plan goes here. '.repeat(20)}`.trim()
  const id = await branchFrom(server, { from: 1, prompt, title: '  Branch\n titles  ' })
  await settled(server, id)
  expect((await server.harness.snapshot(Branch, id, context))?.branch?.intent).toBe(prompt)
  expect((await server.harness.snapshot(Metadata, id, context))?.title).toBe('Branch titles')
  // The given title counts as generated, which is what lets the summary replace it later (summary.ts).
  await until(
    async () =>
      (await server.harness.snapshot(Summaries, id, context))?.generatedTitle === 'Branch titles',
  )
  // A long title is cut at 60 characters, a missing one is the prompt's first 80.
  const long = await branchFrom(server, { from: 1, prompt: 'Work', title: 'x'.repeat(70) })
  expect((await server.harness.snapshot(Metadata, long, context))?.title).toBe(`${'x'.repeat(59)}…`)
  const untitled = await branchFrom(server, { from: 1, prompt: 'y'.repeat(90) })
  expect((await server.harness.snapshot(Metadata, untitled, context))?.title).toBe(
    `${'y'.repeat(79)}…`,
  )
})

it('delivers a branch’s prompt once when the process stops before it is submitted', async () => {
  const { server, home } = await fixture()
  // Without the submit task's definition the task waits, as if the process went down right after creating the branch.
  const conversations = server.host.registry.snapshot().extension('conversations')!
  server.host.registry.install(
    defineExtension({
      ...conversations,
      tasks: conversations.tasks!.filter((task) => task.definition.name !== 'conversations.submit'),
    }),
  )
  const id = await branchFrom(server, { from: 1, prompt: 'Survive a crash', isolated: false })
  const prompts = (target: Server) =>
    target.harness.commit(
      async (tx) =>
        (await tx.scanTasks({ conversationId: id, kind: 'conversations.submit' }, 10)).items,
      context,
    )
  expect((await prompts(server)).map((task) => [task.input, task.state.status])).toEqual([
    [
      { draft: { type: 'input', content: 'Survive a crash', requestId: 'lineage:prompt' } },
      'pending',
    ],
  ])
  expect(
    (await (await server.harness.conversation(id, context))!.context(context)).entries.filter(
      (entry) => entry.conversationId === id,
    ),
  ).toEqual([])
  await server.close()
  servers.splice(servers.indexOf(server), 1)

  const { server: reopened } = await fixture(home)
  await until(async () => (await prompts(reopened))[0].state.status === 'terminal')
  const conversation = await settled(reopened, id)
  // A rerun of the delivery finds the submitted input by its request id.
  await conversation.submit(
    { type: 'input', content: 'Survive a crash', requestId: 'lineage:prompt' },
    context,
  )
  await conversation.waitForIdle(context)
  expect(said((await conversation.context(context)).messages)).toEqual([
    ['user', `You are conversation #${id}.`],
    ['user', 'Survive a crash'],
    ['assistant', 'echo Survive a crash'],
  ])
})

it('defaults a branch to its source’s configuration', async () => {
  const { server } = await fixture()
  const model = { provider: 'faux', modelId: 'faux-1' }
  const other = await server.harness.createConversation(
    { ownership: { kind: 'ownerless' }, agent: { model, thinkingLevel: 'high' } },
    context,
  )
  // Without a choice, the branch keeps its source's configuration while its model has a login here.
  const agentOf = async (id: ConversationId) =>
    (await server.harness.conversation(id, context))!.agent(context)
  const followed = await branchFrom(server, { from: other.id, prompt: 'Follow B', isolated: false })
  expect(await agentOf(followed)).toMatchObject({ model, thinkingLevel: 'high' })
  await settled(server, followed)
})

it('leaves notes by id and compacts @ultimate and a branch each with its own focus', async () => {
  const { server } = await fixture()
  const ultimate = await second(server)
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ultimate.id
  }, context)
  const branch = await branchFrom(server, { from: ultimate.id, prompt: 'Work', isolated: false })
  await settled(server, branch)
  const note = server.host.registry.snapshot().extension('lineage')!.tools![0]
  await note.execute(
    { to: ultimate.id, text: 'Landed something.' },
    { conversationId: branch } as Parameters<typeof note.execute>[1],
    context,
  )
  const notes = (
    await (await server.harness.conversation(ultimate.id, context))!.context(context)
  ).entries.filter((entry) => entry.kind === 'lineage.note')
  expect(notes.map((entry) => [entry.data, textOf(entry.model?.[0]?.content)])).toEqual([
    [{ text: 'Landed something.', from: branch }, `Note from #${branch}: Landed something.`],
  ])
  expect((await server.harness.snapshot(LiveDoc, ultimate.id, context))?.run).toBeUndefined()

  for (const id of [ultimate.id, branch])
    await server.harness.commit(async (tx) => {
      for (let n = 0; n < 8; n++)
        await tx.appendEntry(id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
        })
    }, context)
  const compacted = async (id: ConversationId) => {
    const conversation = (await server.harness.conversation(id, context))!
    await server.harness.waitForTask(await conversation.compact(undefined, context), context)
    return textOf((await conversation.context(context)).entries[0].model?.[0]?.content)
  }
  expect(await compacted(ultimate.id)).toContain('LINEAGE SUMMARY of This is @ultimate')
  expect(await compacted(branch)).toContain('LINEAGE SUMMARY of This is a branch')
})

it('branches in a project root that is no Git repository without asking Git for a commit', async () => {
  const { server } = await fixture()
  const first = await branchFrom(server, { from: 1, prompt: 'Add notes between conversations' })
  await settled(server, first)
  expect(
    server.extensions.trace
      .query()
      .filter((row) => row.callee === 'workspaces' && row.name === 'workspaces.git'),
  ).toEqual([])
})
