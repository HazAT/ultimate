import type { Tx, ConversationId } from '@earendil-works/pi-durable'
import { basename, join } from 'node:path'
import type { JsonValue } from '@earendil-works/chord/json'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { configure, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareChapterRequest } from '../../../lib/chapters.ts'
import { writeJson } from '../../../lib/json-file.ts'
import { context, prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { Metadata } from '../../../server/metadata.ts'
import { docs as lineageDocs } from '../../lineage/server.ts'
import { Messages } from '../../messages/api.ts'
import todosExtension, { Todos } from '../../todos/server.ts'
import { Standing, SubagentsApi } from '../../subagents/api.ts'
import automations, { actions as automationActions, Automations } from '../../automations/server.ts'
import { AutomationsApi } from '../../automations/api.ts'
import type { Automation } from '../../automations/types.shared.ts'
import type { Seed } from '../types.shared.ts'
import type { ConversationSummary } from '../../../shared/protocol.ts'
import dream, { Next } from '../server.ts'
import { applySeed, buildSeed, SeedState, writeSeed } from '../seed.ts'
import { CloudApi } from '../../cloud/api.ts'
import type { CloudService, LastBackup } from '../../cloud/api.ts'
import {
  apis,
  openers,
  temp,
  until,
  eventHost,
  createTestExtensionHost,
} from '../../../test/helpers.ts'

const openedHosts: OpenHost[] = []
afterEach(async () => {
  for (const opened of openedHosts.splice(0)) await opened.close()
})

async function fixture({ todos = true } = {}) {
  const home = await temp('ultimate-dream-seed-')
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  let opened: OpenHost
  const lifecycle = openers()
  let scripts: (Seed['scripts'][number] & { enabled: boolean })[] = []
  let summaries: ConversationSummary[] = []
  const concluded = new Set<ConversationId>()
  const services = apis()
  const tokens = [...lineageDocs, Messages, Next]
  const resources = new Map<string, unknown>()
  const invoke = vi.fn<ExtensionHost['invoke']>(async (extension, action, args) => {
    if (extension !== 'automations' || !['list', 'create', 'describe'].includes(action))
      throw new Error(`Unexpected action ${extension}/${action}`)
    const result = await automationActions[action as 'list' | 'create' | 'describe'](args, {
      host,
    } as ActionContext)
    return action === 'list'
      ? [
          ...(result as Automation[]),
          ...scripts.map(({ ask, state, once, secrets, ...item }) => ({
            ...item,
            subscribers: item.subscribers ?? [],
            script: { ask, state, once, secrets },
          })),
        ]
      : result
  })
  const standingAndConversations = {
    concludedIn: async () => concluded,
    residents: async () => [{ name: 'ultimate', description: '' }],
    standing: async () =>
      opened.harness.commit(async (tx) => {
        const standing = await tx.doc(Standing, ROOT_CONVERSATION_ID)
        if (!standing.ultimate) {
          const created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
          await configure(tx, created.id, {})
          standing.ultimate = created.id
        }
        return standing.ultimate
      }, context),
  }
  const host = createTestExtensionHost({
    ...prepared,
    get chapter() {
      return prepared.chapter
    },
    harness: () => opened.harness,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    metadata: Metadata,
    ...eventHost(() => opened.harness, 'automations'),
    implement: services.implement,
    onClose: () => {},
    projectSetup: async () => ({ decision: false }),
    extensions: () => [{ name: 'subagents', enabled: true }],
    doc: (kind: string) =>
      tokens.find((token) => token.definition.kind === kind) ??
      eventHost(() => opened.harness, 'automations').doc(kind),
    onOpen: lifecycle.onOpen,
    react: () => {},
    notice: () => {},
    want: services.want,
    conversations: () => summaries,
    need: (token: { name: string }) =>
      token.name === AutomationsApi.name ? services.want(AutomationsApi) : standingAndConversations,
    invoke,
  })
  prepared.registry.install(automations(host))
  if (todos) prepared.registry.install(todosExtension(host))
  prepared.registry.install(dream(host))
  const open = async () => {
    opened = await prepared.open(false)
    const closeHarness = opened.close.bind(opened)
    opened.close = async () => {
      await lifecycle.close()
      await closeHarness()
    }
    openedHosts.push(opened)
    await lifecycle.open()
  }
  const close = async () => {
    openedHosts.splice(openedHosts.indexOf(opened), 1)
    await opened.close()
  }
  await open()
  return {
    home,
    host,
    invoke,
    open,
    close,
    /** What a facet reload does: onOpen again on the open harness. */
    reopen: async () => {
      await lifecycle.close()
      await lifecycle.open()
    },
    get harness() {
      return opened.harness
    },
    scripts: (items: (Seed['scripts'][number] & { enabled: boolean })[]) => {
      scripts = items
    },
    conversations: (items: ConversationSummary[], done: ConversationId[] = []) => {
      summaries = items
      for (const id of done) concluded.add(id)
    },
    cloud: (service: CloudService | undefined) => {
      if (service) services.implement(CloudApi, service)
      else services.provided.delete(CloudApi.name)
    },
    async source() {
      // Fall asleep is prepared in @ultimate's conversation: it exists before the seed is built.
      await host.need(SubagentsApi).standing('ultimate', context)
      await opened.harness.commit(async (tx) => {
        const roots = host.doc('lineage.roots')!
        ;(await tx.doc(roots, ROOT_CONVERSATION_ID)).roots = [1]
        const memory = host.doc('lineage.memory')!
        ;(await tx.doc(memory, ROOT_CONVERSATION_ID)).memories = {
          'about-daniel': {
            kind: 'fact',
            line: 'Daniel',
            body: 'Keep user context.',
            source: '#123/456',
            updated: 10,
          },
          lesson: { kind: 'lesson', line: 'Read first', body: 'Read the code.', updated: 20 },
          // A valid slug that a plain object would shadow with its prototype's.
          constructor: { kind: 'fact', line: 'Builds', body: 'Constructors.', updated: 30 },
        }
        if (todos) {
          const list = await tx.doc(Todos, ROOT_CONVERSATION_ID)
          list.items.push(
            { id: 1, text: 'Keep this', owner: 'ultimate', at: 1 },
            { id: 2, text: 'Finished', owner: 'user', at: 1, done: 2 },
          )
          list.next = 3
        }
        const board = await tx.doc(Messages, ROOT_CONVERSATION_ID)
        for (const [id, state] of [
          [100, 'delivered'],
          [101, 'answered'],
          [102, 'dismissed'],
        ] as const) {
          board.messages.push({
            id,
            from: 1 as ConversationId,
            to: 'user',
            text: `Question ${id}`,
            at: 1,
            reply: true,
            state,
            questions: [
              { text: `Choose ${id}?`, kind: 'confirm' },
              {
                text: `Which ${id}?`,
                kind: 'choice',
                options: [
                  { key: 'a', label: 'Keep', detail: 'Stays as is.' },
                  { key: 'b', label: 'Drop', recommended: true },
                ],
              },
            ],
          })
        }
        // Open, asking no questions of its own: the message itself is the question.
        board.messages.push({
          id: 103,
          from: 1 as ConversationId,
          to: 'user',
          text: 'Question 103',
          at: 1,
          reply: true,
          state: 'delivered',
        })
      }, context)
    },
  }
}

/** What @ultimate prepared before Fall asleep. */
const PREPARED = {
  chapter: 'fresh-roots',
  learned: ['I learned one.', 'I keep two.', "I'd like three."],
  handoff: 'I was wiring the dream trigger in built-ins.ts.',
  at: 1,
}

it('carries the seed into a fresh chapter once, including user memory, the handover and its chapter entry', async () => {
  const f = await fixture()
  await f.source()
  await f.host.invoke(
    'automations',
    'create',
    { name: 'Daily', prompt: 'Review', schedule: 'every 1d' },
    new AbortController().signal,
  )
  f.scripts([
    { id: 'A1', name: 'Watch it', ask: 'Watch the build', prompt: 'Summarise', enabled: true },
    { id: 'build-watch', scope: 'project', name: 'Project watch', ask: 'Watch CI', enabled: true },
    { id: 'A2', name: 'Stopped', ask: 'Ignore', enabled: false },
  ])
  const ultimate = (await f.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))!.ultimate
  const summary = (id: number, title: string, more: Partial<ConversationSummary> = {}) =>
    ({ id: id as ConversationId, title, busy: false, ...more }) as ConversationSummary
  // Open work is a branch or side chat not concluded: no root, standing agent, owned child, script run or ACP session.
  f.conversations(
    [
      summary(1, 'Root'),
      summary(ultimate, '@ultimate', { label: 'agent' }),
      summary(40, 'Preview round', { label: 'coordinator' }),
      summary(41, 'Is it hand-written?', { label: 'side-chat' }),
      summary(42, 'Landed'),
      summary(43, 'Scout', { label: 'scout', ownerTaskId: 7 as never }),
      summary(44, 'Watch CI', { label: 'watcher' }),
      summary(45, 'Antigravity', { label: 'acp', external: 'antigravity' }),
    ],
    [42 as ConversationId],
  )
  const seed = await buildSeed(f.host, PREPARED)
  expect(seed.open).toEqual([
    { id: 40, title: 'Preview round', label: 'coordinator' },
    { id: 41, title: 'Is it hand-written?', label: 'side-chat' },
  ])
  expect(seed.counts).toEqual({
    memories: 3,
    todos: 1,
    questions: 3,
    automations: 1,
    scripts: 2,
  })
  expect(seed.memories.constructor).toMatchObject({ line: 'Builds' })
  expect(seed.continues).toEqual({
    conversation: expect.any(Number),
    handoff: PREPARED.handoff,
  })
  expect(seed.questions).toEqual([
    { text: 'Choose 100?', ref: '#100', from: 1 },
    {
      text: 'Which 100?',
      ref: '#100',
      from: 1,
      options: [
        { key: 'a', label: 'Keep' },
        { key: 'b', label: 'Drop', recommended: true },
      ],
    },
    { text: 'Question 103', ref: '#103', from: 1 },
  ])
  expect(seed.todos).toEqual([{ text: 'Keep this', owner: 'ultimate' }])
  expect(seed.automations).toEqual([
    { name: 'Daily', prompt: 'Review', schedule: { kind: 'every', ms: 86400000 } },
  ])
  await writeSeed(join(f.home, 'chapters', 'fresh-roots'), seed)
  await f.close()
  await prepareChapterRequest(f.home, 'fresh-roots')()
  await f.open()
  const contents = async () => ({
    memory: (await f.harness.snapshot(
      f.host.doc('lineage.memory')!,
      ROOT_CONVERSATION_ID,
      context,
    ))!,
    todos: (await f.harness.snapshot(Todos, ROOT_CONVERSATION_ID, context))!,
    seed: (await f.harness.snapshot(SeedState, ROOT_CONVERSATION_ID, context))!,
    automations: (await f.harness.snapshot(Automations, context))!,
  })
  const after = await contents()
  expect(after.memory.memories).toEqual(seed.memories)
  expect((after.memory.memories as typeof seed.memories)['about-daniel'].source).toBe('#123/456')
  expect(after.todos.items.map(({ text, owner }) => ({ text, owner }))).toEqual([
    { text: 'Keep this', owner: 'ultimate' },
    { text: 'Open question (the-beginning#100): Choose 100?', owner: 'user' },
    {
      text: 'Open question (the-beginning#100): Which 100? · options: a) Keep; b) Drop (recommended)',
      owner: 'user',
    },
    { text: 'Open question (the-beginning#103): Question 103', owner: 'user' },
    {
      text: `Recreate script A1 (Watch it): Watch the build · prompt: Summarise · tested run file and state: ${join(f.home, '.ultimate/automations', basename(f.home), 'A1')}/run and state/`,
      owner: 'ultimate',
    },
  ])
  expect(after.todos.next).toBe(6)
  expect(after.seed.applied).toBeGreaterThan(0)
  expect(after.seed.automations).toEqual(['Daily'])
  const chapterEntries = async () => {
    const standing = await f.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context)
    return f.harness.commit(
      async (tx) =>
        (await tx.scanEntries({ conversationId: standing!.ultimate }, 100)).items.filter(
          (entry) => entry.kind === 'dream.chapter',
        ),
      context,
    )
  }
  await until(async () => (await chapterEntries()).length === 1)
  const entry = (await chapterEntries())[0]
  expect(entry.data).toEqual({
    from: seed.from,
    number: 2,
    name: 'fresh-roots',
    learned: PREPARED.learned,
    carried: seed.counts,
  })
  expect(JSON.stringify(entry.model)).toContain('the-beginning#123')
  for (const line of PREPARED.learned) expect(JSON.stringify(entry.model)).toContain(line)
  expect(JSON.stringify(entry.model)).toContain(PREPARED.handoff)
  expect(JSON.stringify(entry.model)).toContain('continue that work')
  const said = (entry.model![0] as { content: string }).content
  expect(said).toContain('- the-beginning#40 (coordinator): Preview round\n')
  expect(said).toContain('- the-beginning#41 (side-chat): Is it hand-written?\n')
  expect(said).toContain('- Question the-beginning#100 from the-beginning#1: Which 100?\n')
  expect(JSON.stringify(entry.model)).toContain(
    '3 memories, 1 todos, 3 questions, 1 automations, 2 scripts',
  )
  // Simulate the crash window: creation committed but dream did not record its automation receipt.
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(SeedState, ROOT_CONVERSATION_ID)).automations = []
  }, context)
  await applySeed(f.host)
  expect(
    Object.values((await contents()).automations.automations).map((item) => item.name),
  ).toEqual(['Daily'])
  // A rediscovered project script with the schedule's name never stands in for its lost create.
  await f.harness.commit(async (tx) => {
    const records = (await tx.doc(Automations)).automations
    delete records.A1
    ;(await tx.doc(SeedState, ROOT_CONVERSATION_ID)).automations = []
  }, context)
  f.scripts([{ id: 'daily', scope: 'project', name: 'Daily', ask: 'Watch', enabled: true }])
  await applySeed(f.host)
  expect(
    Object.values((await contents()).automations.automations).map((item) => [
      item.name,
      item.schedule?.kind,
    ]),
  ).toEqual([['Daily', 'every']])
  f.scripts([])
  const settled = await contents()
  await f.close()
  await f.open()
  const again = await contents()
  expect(again.memory).toEqual(after.memory)
  expect(again.todos).toEqual(after.todos)
  expect(again.seed).toEqual(after.seed)
  expect(again.automations).toEqual(settled.automations)
  expect(await chapterEntries()).toEqual([entry])
})

it('carries running user scripts into the next chapter with their key and profile, and a to-do when that fails', async () => {
  const f = await fixture()
  await f.source()
  f.scripts([
    {
      id: 'A4',
      name: 'Clean up',
      ask: 'Remove done worktrees',
      key: 'cleanup',
      state: 'running',
      once: false,
      subscribers: ['@ultimate'],
      enabled: true,
    },
    {
      id: 'A5',
      name: 'Review monitor',
      ask: 'Review new PRs',
      state: 'running',
      once: false,
      prompt: 'Review it',
      agent: 'reviewer',
      model: { provider: 'faux', modelId: 'faux-1' },
      enabled: true,
    },
    { id: 'A6', name: 'Half written', ask: 'Watch', state: 'writing', prompt: 'Go', enabled: true },
    {
      id: 'A7',
      name: 'Needs a secret',
      ask: 'Watch with a token',
      state: 'running',
      secrets: ['MISSING_TOKEN'],
      subscribers: ['@ultimate'],
      enabled: true,
    },
  ])
  const folder = (id: string) => join(f.home, '.ultimate/automations', basename(f.home), id)
  const invoke = f.invoke.getMockImplementation()!
  // A7's create commits and its first launch then fails, as a missing secret does.
  f.invoke.mockImplementation(async (extension, action, args, signal, conversation) => {
    const carry = (args as { carry?: { id: string } } | null)?.carry
    if (carry?.id !== 'A7') return invoke(extension, action, args, signal, conversation)
    await invoke(
      extension,
      action,
      {
        name: 'Needs a secret',
        schedule: 'every 1d',
        prompt: 'Stand in',
        key: 'seed:fresh-roots:script:A7',
      },
      signal,
      conversation,
    )
    throw new Error('Missing secret MISSING_TOKEN')
  })
  const seed = await buildSeed(f.host, PREPARED)
  await writeSeed(join(f.home, 'chapters', 'fresh-roots'), seed)
  await f.close()
  await prepareChapterRequest(f.home, 'fresh-roots')()
  await f.open()
  const carried = f.invoke.mock.calls
    .filter(([, action, args]) => action === 'create' && !!(args as { carry?: unknown }).carry)
    .map(([, , args]) => args)
  expect(carried).toEqual([
    {
      name: 'Clean up',
      ask: 'Remove done worktrees',
      key: 'cleanup',
      once: false,
      subscribers: ['@ultimate'],
      carry: { chapter: 'the-beginning', id: 'A4' },
    },
    {
      name: 'Review monitor',
      ask: 'Review new PRs',
      key: 'seed:fresh-roots:script:A5',
      once: false,
      prompt: 'Review it',
      agent: 'reviewer',
      model: { provider: 'faux', modelId: 'faux-1' },
      carry: { chapter: 'the-beginning', id: 'A5' },
    },
    {
      name: 'Needs a secret',
      ask: 'Watch with a token',
      key: 'seed:fresh-roots:script:A7',
      secrets: ['MISSING_TOKEN'],
      subscribers: ['@ultimate'],
      carry: { chapter: 'the-beginning', id: 'A7' },
    },
  ])
  // A7 was created and its launch failed: its watcher repairs it, so no to-do makes a second one.
  expect(
    Object.values((await f.harness.snapshot(Automations, context))!.automations).map(
      (item) => item.key,
    ),
  ).toContain('seed:fresh-roots:script:A7')
  const todos = (await f.harness.snapshot(Todos, ROOT_CONVERSATION_ID, context))!.items
    .map(({ text }) => text)
    .filter((text) => text.startsWith('Recreate script'))
  expect(todos).toEqual([
    `Recreate script A6 (Half written): Watch · prompt: Go · tested run file and state: ${folder('A6')}/run and state/`,
    expect.stringMatching(
      /^Recreate script A4 \(Clean up\).* · carrying it failed: .*there is no script to carry$/,
    ),
    expect.stringMatching(/^Recreate script A5 \(Review monitor\).* · carrying it failed: /),
  ])
  expect((await f.harness.snapshot(SeedState, ROOT_CONVERSATION_ID, context))!.automations).toEqual(
    ['script:A4', 'script:A5', 'script:A7'],
  )
})

it.each(['on', 'off'] as const)(
  'backs up a chapter Fall asleep opened once, only with cloud backups on: %s',
  async (status) => {
    const f = await fixture()
    await f.source()
    const seed = await buildSeed(f.host, PREPARED)
    let last: LastBackup | undefined
    const backup = vi.fn<CloudService['backup']>(async () => {
      last = { id: 'first', at: 1, machine: 'here', bytes: 1, uploaded: 1 }
      return last
    })
    f.cloud({ status: async () => status, backup, lastBackup: async () => last })
    await writeSeed(join(f.home, 'chapters', 'fresh-roots'), seed)
    await f.close()
    await prepareChapterRequest(f.home, 'fresh-roots')()
    await f.open()
    if (status === 'on') await until(() => last !== undefined)
    // A facet reload and a later restart open the chapter again: its backup is recorded, so none follows.
    await f.reopen()
    await f.close()
    await f.open()
    expect(backup).toHaveBeenCalledTimes(status === 'on' ? 1 : 0)
  },
)

it('carries subscriber-only schedules as to-dos instead of recreating stale conversation ids', async () => {
  const f = await fixture()
  await f.source()
  await f.host.invoke(
    'automations',
    'create',
    {
      name: 'Wake me',
      schedule: 'every 1d',
      subscribers: [ROOT_CONVERSATION_ID],
    },
    new AbortController().signal,
  )
  const seed = await buildSeed(f.host, PREPARED)
  expect(seed.automations).toEqual([{ name: 'Wake me', schedule: { kind: 'every', ms: 86400000 } }])
  expect(seed.counts.automations).toBe(1)
  await writeSeed(f.host.chapter.dir, seed)
  await applySeed(f.host)
  const todos = (await f.harness.snapshot(Todos, ROOT_CONVERSATION_ID, context))!.items
  expect(
    todos.some((item) =>
      item.text.includes('Recreate schedule automation (Wake me) with new subscribers'),
    ),
  ).toBe(true)
  expect((await f.harness.snapshot(SeedState, ROOT_CONVERSATION_ID, context))!.automations).toEqual(
    [],
  )
})

it("leaves a goal's own reminder behind with its goal", async () => {
  const f = await fixture()
  await f.source()
  const signal = new AbortController().signal
  await f.host.invoke(
    'automations',
    'create',
    {
      name: 'Goal reminder · goal 3',
      schedule: 'every 30m',
      subscribers: ['@ultimate'],
      key: 'goal.reminder:3',
    },
    signal,
  )
  await f.host.invoke(
    'automations',
    'create',
    { name: 'Standup', schedule: 'every 1d', subscribers: ['@ultimate'] },
    signal,
  )
  const seed = await buildSeed(f.host, PREPARED)
  expect(seed.automations.map(({ name }) => name)).toEqual(['Standup'])
})

it('carries event and standing context triggers, but leaves numeric context targets for recreation', async () => {
  const f = await fixture()
  await f.source()
  const signal = new AbortController().signal
  const triggers: JsonValue[] = [
    {
      name: 'Landed',
      prompt: 'Review landing',
      event: { name: 'workspaces.landed', where: { target: 'main' } },
      thinking: 'high',
    },
    {
      name: 'Standing context',
      prompt: 'Review context',
      condition: { metric: 'context', of: '@ultimate', above: 80 },
    },
    {
      name: 'Old context',
      prompt: 'Review old context',
      condition: { metric: 'context', of: '#1', above: 80 },
    },
  ]
  for (const args of triggers) await f.host.invoke('automations', 'create', args, signal)
  const seed = await buildSeed(f.host, PREPARED)
  expect(seed.counts.automations).toBe(3)
  expect(seed.automations[0]).toEqual({
    name: 'Landed',
    prompt: 'Review landing',
    event: { name: 'workspaces.landed', where: { target: 'main' } },
    thinking: 'high',
  })
  expect(seed.automations[1].condition).toEqual({
    metric: 'context',
    of: '@ultimate',
    above: 80,
    cooldownMs: 3600000,
  })
  await writeSeed(join(f.home, 'chapters', 'triggers'), seed)
  await f.close()
  await prepareChapterRequest(f.home, 'triggers')()
  await f.open()
  await applySeed(f.host)
  const carried = await automationActions.list(null, { host: f.host } as ActionContext)
  expect(carried.map((a) => a.name)).toEqual(['Landed', 'Standing context'])
  expect(carried[0].event).toMatchObject({ name: 'workspaces.landed', where: { target: 'main' } })
  expect(carried[1].condition).toMatchObject({ of: '@ultimate', armed: true })
  const todos = (await f.harness.snapshot(Todos, ROOT_CONVERSATION_ID, context))!.items
  expect(
    todos.some((item) =>
      item.text.includes('Recreate context automation (Old context) with new conversation target'),
    ),
  ).toBe(true)
  expect((await f.harness.snapshot(SeedState, ROOT_CONVERSATION_ID, context))?.automations).toEqual(
    ['Landed', 'Standing context'],
  )
})

it.each([true, false])(
  'settles a switching sleep on open and clears the chapter-change lock: switched = %s',
  async (switched) => {
    const f = await fixture()
    const sleep = { chapter: 'next', phase: 'switching' as const, backup: { id: 'final' }, at: 1 }
    await f.harness.commit(async (tx) => {
      ;(await tx.doc(Next, ROOT_CONVERSATION_ID)).sleep = sleep
    }, context)
    const lock = f.host.resource('dream.switching', () => ({ busy: false }))
    lock.busy = true
    await f.close()
    if (switched)
      await writeJson(join(f.home, 'chapters.json'), {
        active: 'the-beginning',
        chapters: [{ name: 'the-beginning' }, { name: 'next' }],
      })
    await f.open()
    const settled = (await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))!.sleep
    expect(settled).toEqual({
      ...sleep,
      phase: switched ? 'asleep' : 'failed',
      ...(switched ? {} : { error: 'The restart into the new chapter failed' }),
      at: expect.any(Number),
    })
    expect(settled!.at).toBeGreaterThan(sleep.at)
    expect(lock.busy).toBe(false)
  },
)

it.each(['seeding', 'backing up'] as const)(
  'fails a sleep a restart stopped in %s, so nothing stays stuck and a retry is allowed',
  async (phase) => {
    const f = await fixture()
    await f.harness.commit(async (tx) => {
      ;(await tx.doc(Next, ROOT_CONVERSATION_ID)).sleep = { chapter: 'next', phase, at: 1 }
    }, context)
    await f.close()
    await f.open()
    expect((await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))!.sleep).toMatchObject({
      phase: 'failed',
      error: expect.stringContaining('nothing moved'),
    })
  },
)

it('keeps a running chapter change when a facet reload runs onOpen again', async () => {
  const f = await fixture()
  const sleep = { chapter: 'next', phase: 'switching' as const, at: 1 }
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Next, ROOT_CONVERSATION_ID)).sleep = sleep
  }, context)
  const lock = f.host.resource('dream.switching', () => ({ busy: false }))
  lock.busy = true
  // A reinstalled facet's onOpen on the same, still open harness.
  await f.reopen()
  expect(lock.busy).toBe(true)
  expect((await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))!.sleep).toEqual(sleep)
})

it('seeds a chapter without the optional to-dos extension', async () => {
  const f = await fixture({ todos: false })
  await f.source()
  const seed = await buildSeed(f.host, PREPARED)
  expect(seed.todos).toEqual([])
  expect(seed.questions).toHaveLength(3)
  await writeSeed(join(f.home, 'chapters', 'without-todos'), seed)
  await f.close()
  await prepareChapterRequest(f.home, 'without-todos')()
  await f.open()
  const memory = f.host.doc('lineage.memory')!
  expect((await f.harness.snapshot(memory, ROOT_CONVERSATION_ID, context))!.memories).toEqual(
    seed.memories,
  )
  expect(
    (await f.harness.snapshot(SeedState, ROOT_CONVERSATION_ID, context))!.applied,
  ).toBeGreaterThan(0)
  const ultimate = (await f.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))!.ultimate
  const conversation = (await f.harness.conversation(ultimate, context))!
  await conversation.waitForIdle(context)
  const view = await conversation.context(context)
  expect(view.entries.find((entry) => entry.kind === 'dream.chapter')?.data).toMatchObject({
    name: 'without-todos',
  })
})

it('merges root memories by updated, maps automation options, and rejects duplicate schedule names', async () => {
  const f = await fixture()
  await f.source()
  await f.harness.commit(async (tx: Tx) => {
    const root = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    ;(await tx.doc(f.host.doc('lineage.roots')!, ROOT_CONVERSATION_ID)).roots = [1, root.id]
    ;(await tx.doc(f.host.doc('lineage.memory')!, root.id)).memories = {
      lesson: { kind: 'lesson', line: 'Newer', body: 'Use the latest.', updated: 30 },
    }
  }, context)
  await f.host.invoke(
    'automations',
    'create',
    { name: 'Review', prompt: 'Read', schedule: 'every 1d', thinking: 'high' },
    new AbortController().signal,
  )
  let seed = await buildSeed(f.host, PREPARED)
  expect(seed.memories.lesson.line).toBe('Newer')
  expect(seed.memories['about-daniel']).toBeDefined()
  expect(seed.automations[0].thinking).toBe('high')
  await f.harness.commit(async (tx) => {
    const records = (await tx.doc(Automations)).automations
    records.A1.agent = 'reviewer'
    records.A1.model = { provider: 'faux', modelId: 'test' }
    records.A2 = { ...records.A1, id: 'A2', name: 'Paused', enabled: false }
  }, context)
  seed = await buildSeed(f.host, PREPARED)
  expect(seed.automations).toHaveLength(1)
  expect(seed.automations[0]).toMatchObject({
    agent: 'reviewer',
    model: { provider: 'faux', modelId: 'test' },
    thinking: 'high',
  })
  await f.harness.commit(async (tx) => {
    const records = (await tx.doc(Automations)).automations
    records.A2 = { ...records.A1, id: 'A2' }
  }, context)
  await expect(buildSeed(f.host, PREPARED)).rejects.toThrow('unique automation names: Review')
})
