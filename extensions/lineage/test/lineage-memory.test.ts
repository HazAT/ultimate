import type { ConversationId } from '@earendil-works/pi-durable'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  CompactionTask,
  configure,
  defineExtension,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { applyMemoryOps, MEMORY_LIMIT, migrateRootMemory } from '../memory.ts'
import { Memory } from '../api.ts'
import type { MemoryItem } from '../refs.ts'
import { validateToolArguments } from '@earendil-works/pi-ai/utils/validation'
import { Standing } from '../../subagents/api.ts'
import { context } from '../../../server/harness.ts'
import { branchProbe, fauxServer, post, sourceCopy, temp, until } from '../../../test/helpers.ts'
import { anchor } from './lineage-fixture.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp())
  await branchProbe(ultimateRoot)
  // The default summary model is faux's own on a faux server.
  await writeFile(join(ultimateRoot, '.ultimate/settings.json'), JSON.stringify({}))
})
type Server = Awaited<ReturnType<typeof fauxServer>>
const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const textOf = (content: unknown) =>
  typeof content === 'string'
    ? content
    : ((content ?? []) as { type: string; text?: string }[])
        .flatMap((part) => (part.type === 'text' ? [part.text!] : []))
        .join('')

/** A faux server that echoes; compaction summary requests are recorded and can be held. */
async function fixture() {
  const home = await temp('ultimate-memory-')
  const server = await fauxServer({ ultimateRoot, home, userHome: home })
  servers.push(server)
  const state = {
    condensed: [] as string[],
    // Holds a compaction's summary request until it resolves.
    gate: undefined as Promise<void> | undefined,
  }
  const route: FauxResponseFactory = async (transcript) => {
    server.host.faux!.appendResponses([route])
    const [system, first] = transcript.messages
    if (system?.role === 'system' && textOf(system.content).startsWith('You condense')) {
      state.condensed.push(textOf(first.content))
      await state.gate
    }
    // Titles, reply summaries and compactions carry a system prompt of their own.
    if (system?.role === 'system' && textOf(system.content)) return fauxAssistantMessage('{}')
    const last = transcript.messages.findLast((message) => message.role === 'user')
    return fauxAssistantMessage(`echo ${textOf(last?.content)}`)
  }
  server.host.faux!.setResponses([route])
  return { server, state }
}

const memories = async (server: Server, owner = ROOT_CONVERSATION_ID) =>
  (await server.harness.snapshot(Memory, owner, context))?.memories ?? {}
const apply = (server: Server, ops: unknown[], owner = 1) =>
  server.harness.commit(
    (tx) => applyMemoryOps(tx, owner as ConversationId, ops, Date.UTC(2026, 9, 21)),
    context,
  )
const add = (slug: string, line = `About ${slug}`) => ({
  op: 'add',
  slug,
  kind: 'fact',
  line,
  body: `${line}, in full.`,
})
const branch = async (server: Server, prompt: string, from = 1, at?: number) => {
  const { status, data } = await post(server, '/api/extensions/branch-probe/actions/branch', {
    args: { from, prompt, ...(at === undefined ? {} : { at }) },
  })
  expect([status, data.error]).toEqual([200, undefined])
  const id = data.result.id as ConversationId
  const conversation = (await server.harness.conversation(id, context))!
  await conversation.waitForIdle(context)
  return { id, conversation }
}
const tool = (server: Server, name: string) =>
  server.host.registry
    .snapshot()
    .extension('lineage')!
    .tools!.find((candidate) => candidate.name === name)!
const run = async (server: Server, name: string, args: object, caller: number) => {
  const found = tool(server, name)
  const api = {
    conversationId: caller,
    commit: (change: Parameters<typeof server.harness.commit>[0]) =>
      server.harness.commit(change, context),
  } as unknown as Parameters<typeof found.execute>[1]
  const result = await found.execute(args, api, context)
  return textOf(result.output)
}

it('applies memory ops atomically and holds the cap', async () => {
  const { server } = await fixture()
  expect(await apply(server, [add('pnpm'), add('node')])).toBe(
    'Added pnpm, node in the project memory.',
  )
  expect(
    await apply(server, [
      { op: 'update', slug: 'pnpm', line: 'Use pnpm 11' },
      { op: 'delete', slug: 'node' },
    ]),
  ).toBe('updated pnpm; deleted node in the project memory.')
  expect(await memories(server)).toEqual({
    pnpm: {
      kind: 'fact',
      line: 'Use pnpm 11',
      body: 'About pnpm, in full.',
      updated: Date.UTC(2026, 9, 21),
    },
  })

  // Any invalid op refuses the whole batch: the valid add before it is not written either.
  for (const [ops, error] of [
    [[add('fine'), add('pnpm')], 'pnpm exists'],
    [[add('fine'), { op: 'update', slug: 'missing', line: 'x' }], 'no memory missing'],
    [[add('fine'), { op: 'delete', slug: 'missing' }], 'no memory missing'],
    [[add('fine'), add('Bad_Slug')], 'slug must match'],
    [[add('fine'), add('long', 'x'.repeat(121))], 'line is 121 characters; it must be at most 120'],
    [[add('fine'), { ...add('multi'), line: 'one\ntwo' }], 'one non-empty line'],
    [
      [add('fine'), { ...add('big'), body: 'x'.repeat(2001) }],
      'body is 2001 characters; a fact body must be at most 2000',
    ],
    [
      [add('fine'), { ...add('shelved'), kind: 'archive', body: 'x'.repeat(10_001) }],
      'body is 10001 characters; an archive body must be at most 10000',
    ],
    [
      [add('fine'), { op: 'update', slug: 'pnpm', body: 'x'.repeat(2001) }],
      'a fact body must be at most 2000',
    ],
    [[add('fine'), { ...add('odd'), kind: 'opinion' }], 'kind must be'],
  ] as const)
    await expect(apply(server, [...ops])).rejects.toThrow(error)
  expect(Object.keys(await memories(server))).toEqual(['pnpm'])

  // An archive memory carries the whole archive entry; turning it into another kind refuses the long body.
  await apply(server, [{ ...add('shelved'), kind: 'archive', body: `${'x'.repeat(9_999)}😀` }])
  await expect(apply(server, [{ op: 'update', slug: 'shelved', kind: 'fact' }])).rejects.toThrow(
    'a fact body must be at most 2000',
  )
  await apply(server, [{ op: 'delete', slug: 'shelved' }])

  // At the cap a further add refuses; a delete and an add in one batch pass.
  await apply(
    server,
    Array.from({ length: MEMORY_LIMIT - 1 }, (_, index) => add(`m-${index}`)),
  )
  expect(Object.keys(await memories(server))).toHaveLength(MEMORY_LIMIT)
  await expect(apply(server, [add('one-more')])).rejects.toThrow('exceed the limit of 150')
  await apply(server, [{ op: 'delete', slug: 'm-0' }, add('one-more')])
  const after = await memories(server)
  expect(Object.keys(after)).toHaveLength(MEMORY_LIMIT)
  expect(after['one-more']).toBeDefined()
  expect(after['m-0']).toBeUndefined()
})

it('reads memories with memory; only @ultimate writes them, on its own conversation', async () => {
  const { server } = await fixture()
  const { id } = await branch(server, 'Reader')
  await expect(run(server, 'memory', {}, id)).rejects.toThrow('@ultimate has not started yet')
  const standing = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const ultimate = standing.data.result as ConversationId
  expect(await run(server, 'memory', {}, id)).toBe('The project has no memories yet.')
  expect(await run(server, 'memory', { query: 'anything' }, id)).toBe(
    'The project has no memories yet.',
  )
  // A branch finds the deferred tool with tool_search, so the call itself is refused.
  await expect(run(server, 'remember', { ops: [add('pnpm')] }, id)).rejects.toThrow(
    'Only @ultimate writes project memory',
  )
  expect(
    await run(
      server,
      'remember',
      {
        ops: [
          add('pnpm'),
          { ...add('lint'), source: '#2/3' },
          { ...add('board'), kind: 'archive' },
        ],
      },
      ultimate,
    ),
  ).toBe('Added pnpm, lint, board in the project memory.')
  expect(Object.keys(await memories(server, ultimate)).toSorted()).toEqual([
    'board',
    'lint',
    'pnpm',
  ])
  expect(await memories(server)).toEqual({})
  expect(await run(server, 'memory', {}, ultimate)).toMatch(
    /^Project memory \(3\):\nboard \[archive\] — About board/,
  )
  await run(server, 'remember', { ops: [{ op: 'delete', slug: 'board' }] }, ultimate)
  await expect(
    run(server, 'remember', { ops: [add('new'), { op: 'delete', slug: 'gone' }] }, ultimate),
  ).rejects.toThrow('no memory gone')
  // Schema validation lets an over-long line through, so the model reads which op is too long and by how much.
  const long = { ops: [{ op: 'delete', slug: 'lint' }, add('long', 'x'.repeat(121))] }
  validateToolArguments(tool(server, 'remember'), {
    type: 'toolCall',
    id: 'call',
    name: 'remember',
    arguments: long,
  })
  await expect(run(server, 'remember', long, ultimate)).rejects.toThrow(
    'Op 2: line is 121 characters; it must be at most 120: shorten it',
  )
  expect(Object.keys(await memories(server, ultimate)).toSorted()).toEqual(['lint', 'pnpm'])
  expect(await run(server, 'memory', {}, id)).toMatch(
    /^Project memory \(2\):\nlint \[fact\] — About lint \(updated \d{4}-\d\d-\d\d\)\npnpm \[fact\]/,
  )
  expect(await run(server, 'memory', { read: 'lint' }, id)).toMatch(
    /^lint \[fact\] — About lint \(updated [\d-]+\)\nSource: #2\/3\n\nAbout lint, in full\.$/,
  )
  // An unknown slug, say one deleted since the caller saw it, answers with the index instead of failing.
  const stale = await run(server, 'memory', { read: ['lint', 'pnpm', 'nope'] }, id)
  expect(stale).toMatch(
    /^lint \[fact\][^]*About lint, in full\.\n\n---\n\npnpm \[fact\][^]*About pnpm, in full\.\n\nNo memory nope\. Project memory \(2\):\n/,
  )
  // Without the classify extension a query answers with the index.
  expect(await run(server, 'memory', { query: 'which package manager' }, id)).toMatch(
    /^Memory search is unavailable \([^)]+\); the index instead:\nProject memory \(2\):/,
  )
  // The user's forget goes through the same write path.
  const forgot = await post(server, '/api/extensions/lineage/actions/forget', {
    args: { slug: 'lint' },
  })
  expect(forgot.data.result).toEqual({ summary: 'deleted lint in the project memory.' })
  expect(Object.keys(await memories(server, ultimate))).toEqual(['pnpm'])
})

// The project memory lived on root #1 until @ultimate held it; a project with memories must keep every one of them.
it('moves the memories root #1 kept onto @ultimate, once and whole, and refuses a conflicting slug', async () => {
  const { server } = await fixture()
  const item = (line: string): MemoryItem => ({
    kind: 'decision',
    line,
    body: `${line}.`,
    updated: 1,
  })
  await server.harness.commit(async (tx) => {
    Object.assign((await tx.doc(Memory, ROOT_CONVERSATION_ID)).memories, {
      a: item('A'),
      b: { ...item('B'), source: '#47/12', kind: 'archive' as const },
    })
  }, context)
  // Without @ultimate there is nowhere to move them; they stay where they are.
  await server.harness.commit(migrateRootMemory, context)
  expect(Object.keys(await memories(server))).toEqual(['a', 'b'])
  const standing = await post(server, '/api/extensions/subagents/actions/standing', {
    args: { name: 'ultimate' },
  })
  const ultimate = standing.data.result as ConversationId
  const before = await memories(server)
  // The first memory call moves them; @ultimate's own memories stay, identical ones merge.
  await server.harness.commit(async (tx) => {
    Object.assign((await tx.doc(Memory, ultimate)).memories, { own: item('Own'), a: item('A') })
  }, context)
  await run(server, 'memory', {}, ultimate)
  expect(await memories(server, ultimate)).toEqual({ ...before, own: item('Own') })
  expect(await memories(server)).toEqual({})
  // Running it again finds nothing to move.
  await server.harness.commit(migrateRootMemory, context)
  expect(Object.keys(await memories(server, ultimate)).toSorted()).toEqual(['a', 'b', 'own'])

  // A slug both hold with different content stops the move with both untouched.
  await server.harness.commit(async (tx) => {
    ;(await tx.doc(Memory, ROOT_CONVERSATION_ID)).memories.own = item('Other')
    ;(await tx.doc(Memory, ROOT_CONVERSATION_ID)).memories.c = item('C')
  }, context)
  await expect(server.harness.commit(migrateRootMemory, context)).rejects.toThrow(
    'both hold own with different content',
  )
  expect(Object.keys(await memories(server)).toSorted()).toEqual(['c', 'own'])
  expect((await memories(server, ultimate)).own).toEqual(item('Own'))
})

it('wakes @ultimate once after its manual compaction, never after an automatic one', async () => {
  const { server, state } = await fixture()
  const ultimate = await server.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const { model } = await server.root.agent(context)
  const fill = (from: number) =>
    server.harness.commit(async (tx) => {
      for (let n = from; n < from + 8; n++)
        await tx.appendEntry(ultimate.id, {
          kind: 'pi.user',
          model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
        })
    }, context)
  await server.harness.commit(async (tx) => {
    await configure(tx, ultimate.id, { model })
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = ultimate.id
  }, context)
  await fill(0)
  const kinds = async () => (await ultimate.context(context)).entries.map((entry) => entry.kind)
  const wakeTasks = () =>
    server.harness.commit(
      async (tx) =>
        (await tx.scanTasks({ conversationId: ultimate.id, kind: 'lineage.woken' }, 10)).items,
      context,
    )
  // An automatic compaction continues the run it interrupted, so it wakes nothing.
  for (const reason of ['threshold', 'overflow'] as const) {
    const automatic = await server.harness.commit(
      (tx) =>
        tx.createTask(
          CompactionTask,
          { reason },
          { ownership: { kind: 'conversation' }, conversationId: ultimate.id, background: true },
        ),
      context,
    )
    await server.harness.waitForTask(automatic, context)
    expect((await kinds())[0]).toBe('pi.compaction')
    await fill(10)
  }
  expect(await wakeTasks()).toEqual([])
  expect(await kinds()).not.toContain('lineage.woken')

  // A second call while one runs is refused.
  const { taskId } = JSON.parse(await run(server, 'compact', {}, ultimate.id))
  await expect(run(server, 'compact', {}, ultimate.id)).rejects.toThrow('Already compacting')
  await server.harness.waitForTask(taskId, context)
  await until(async () => (await kinds()).includes('lineage.woken'))
  await ultimate.waitForIdle(context)
  const tasks = await wakeTasks()
  expect(tasks.map((task) => task.input)).toEqual([{ id: ultimate.id, compaction: taskId }])
  const view = await ultimate.context(context)
  const woken = view.entries.filter((entry) => entry.kind === 'lineage.woken')
  expect(woken).toHaveLength(1)
  expect(textOf(woken[0].model?.[0]?.content)).toContain('Your context was just compacted')
  // It follows the manual summary, which now heads the context, and started a turn that answered it.
  expect(view.entries[0].kind).toBe('pi.compaction')
  expect(view.entries[0].data).toEqual({ reason: 'manual' })
  const last = (await ultimate.context(context)).entries.at(-1)!
  expect(last.kind).toBe('pi.assistant')

  // A summary that goes stale, because a reset replaced its context while it was written, wakes nothing.
  await fill(20)
  const release = Promise.withResolvers<void>()
  state.gate = release.promise
  const asked = state.condensed.length
  const stale = await ultimate.compact(undefined, context)
  await until(() => state.condensed.length > asked)
  // It waits on the compaction without holding an invocation.
  await until(async () =>
    (await wakeTasks()).some(
      (task) =>
        (task.input as { compaction: number }).compaction === stale &&
        task.state.status === 'waiting',
    ),
  )
  await ultimate.reset(undefined, context)
  release.resolve()
  await server.harness.waitForTask(stale, context)
  await until(async () => (await wakeTasks()).every((task) => task.state.status === 'terminal'))
  expect((await wakeTasks()).map((task) => task.input)).toContainEqual({
    id: ultimate.id,
    compaction: stale,
  })
  expect(await kinds()).toEqual(['pi.reset'])
})

it('lets any conversation compact itself with the tool and wakes it to continue', async () => {
  const { server } = await fixture()
  const other = await server.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const { model } = await server.root.agent(context)
  await server.harness.commit(async (tx) => {
    await configure(tx, other.id, { model })
    for (let n = 0; n < 8; n++)
      await tx.appendEntry(other.id, {
        kind: 'pi.user',
        model: [{ role: 'user', content: `Part ${n} ${'word '.repeat(4000)}`, timestamp: n }],
      })
  }, context)
  const { taskId } = JSON.parse(await run(server, 'compact', {}, other.id))
  await server.harness.waitForTask(taskId, context)
  const kinds = async () => (await other.context(context)).entries.map((entry) => entry.kind)
  await until(async () => (await kinds()).includes('lineage.woken'))
  await other.waitForIdle(context)
  const view = await other.context(context)
  expect(view.entries[0].kind).toBe('pi.compaction')
  const woken = view.entries.filter((entry) => entry.kind === 'lineage.woken')
  expect(woken).toHaveLength(1)
  expect(textOf(woken[0].model?.[0]?.content)).toBe(
    'Your context was just compacted. Read the summary above, then continue where you left off.',
  )
  // A subagent's report is its run's answer: it does not compact itself into a second run.
  server.host.registry.install(defineExtension({ name: 'lineage-test', tasks: [anchor] }))
  const child = await server.harness.commit(async (tx) => {
    const owner = await tx.createTask(anchor, null, {
      ownership: { kind: 'conversation' },
      conversationId: other.id,
      background: true,
    })
    return (await tx.createConversation({ ownership: { kind: 'task', taskId: owner } })).id
  }, context)
  await expect(run(server, 'compact', {}, child)).rejects.toThrow('A subagent does not compact')
})
