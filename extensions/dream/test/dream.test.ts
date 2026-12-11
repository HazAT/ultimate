import type { ConversationId, EntryId } from '@earendil-works/pi-durable'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { configure, defineExtension, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it, vi } from 'vitest'
import { writeJson } from '../../../lib/json-file.ts'
import { prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { Metadata } from '../../../server/metadata.ts'
import type { ConversationSummary } from '../../../shared/protocol.ts'
import { docs as lineageDocs } from '../../lineage/server.ts'
import { Messages } from '../../messages/api.ts'
import { Todos } from '../../todos/server.ts'
import { Standing } from '../../subagents/api.ts'
import { ContextUsageDoc } from '../../conversations/api.ts'
import { SubmitAfter, submitAfter } from '../../conversations/submit.ts'
import automations, { actions as automationActions, Automations } from '../../automations/server.ts'
import { Hold } from '../../automations/api.ts'
import { DreamApi } from '../api.ts'
import dream, { actions, branched, Next, toolStats, userActions } from '../server.ts'
import { buildSeed } from '../seed.ts'
import {
  AUTOMATION_NAME,
  BuiltInDoc,
  ensureAutomation,
  fired,
  PAUSE_NAME,
  PauseDoc,
} from '../built-ins.ts'
import {
  apis,
  eventHost,
  openers,
  temp,
  until,
  createTestExtensionHost,
} from '../../../test/helpers.ts'

const openedHosts: OpenHost[] = []
/** The extensions' close callbacks: automations' minute timer stops before its harness closes. */
const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  // Both lists before the first await, so a hook past its timeout cannot close the next test's hosts.
  const closing = closers.splice(0)
  const hosts = openedHosts.splice(0)
  for (const close of closing) await close()
  for (const opened of hosts) await opened.close()
  vi.useRealTimers()
})

/** A real harness with automations and dream installed, and @ultimate. */
async function fixture() {
  const home = await temp('ultimate-dream-')
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  let opened: OpenHost
  const lifecycle = openers()
  closers.push(lifecycle.close)
  const tokens = [...lineageDocs, Messages, Todos]
  const resources = new Map<string, unknown>()
  const summaries: ConversationSummary[] = []
  const events = eventHost(() => opened.harness, 'test')
  const services = apis(
    new Map<string, unknown>([
      ['messages', { send: async () => ({}) }],
      ['lineage', { rootOf: async () => undefined }],
      ['conversations', { submitAfter, concludedIn: async () => new Set() }],
      [
        'subagents',
        {
          residents: async () => [{ name: 'ultimate', description: '' }],
          standing: async () =>
            (await opened.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))!.ultimate,
        },
      ],
    ]),
  )
  const invoke = vi.fn<ExtensionHost['invoke']>(async (extension, action, args) => {
    if (extension !== 'automations') throw new Error(`Unexpected ${extension}/${action}`)
    return automationActions[action as 'list'](args, { host } as ActionContext)
  })
  const host = createTestExtensionHost({
    ...prepared,
    ...events,
    ...services,
    get chapter() {
      return prepared.chapter
    },
    harness: () => opened.harness,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    metadata: Metadata,
    onClose: (callback: () => Promise<void>) => void closers.push(callback),
    onOpen: lifecycle.onOpen,
    projectSetup: async () => ({ decision: false }),
    projectSettings: async () => ({}),
    extensions: () => [
      { name: 'subagents', enabled: true },
      { name: 'automations', enabled: true },
    ],
    conversations: () => summaries,
    doc: (kind: string) =>
      tokens.find((token) => token.definition.kind === kind) ?? events.doc(kind),
    notice: () => {},
    invoke,
  })
  prepared.registry.install(defineExtension({ name: 'conversations', tasks: [SubmitAfter] }))
  prepared.registry.install(automations(host))
  prepared.registry.install(dream(host))
  opened = await prepared.open(false)
  openedHosts.push(opened)
  const ultimate = await opened.harness.commit(async (tx) => {
    const created = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, created.id, {})
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = created.id
    return created.id
  }, context)
  await lifecycle.open()
  await events.start()
  const harness = opened.harness
  const own = async () => (await harness.snapshot(BuiltInDoc, ROOT_CONVERSATION_ID, context))?.id
  const ownPause = async () => (await harness.snapshot(PauseDoc, ROOT_CONVERSATION_ID, context))?.id
  const ids = async () => Object.keys((await harness.snapshot(Automations, context))!.automations)
  const record = async (id: string) =>
    (await harness.snapshot(Automations, context))!.automations[id]
  /** @ultimate's context usage, as conversations measures it after an answer. */
  const usage = (percent: number) =>
    harness.commit(async (tx) => {
      Object.assign(await tx.doc(ContextUsageDoc, ultimate), {
        percent,
        tokens: percent * 10000,
        window: 1000000,
        at: Date.now(),
      })
    }, context)
  /** @ultimate's `dream.*` submissions, oldest first: their request ids and types. */
  const requests = async () =>
    (
      await prepared.scanSubmissions(
        { conversationId: ultimate, order: 'ascending' },
        50,
        undefined,
        context,
      )
    ).items.flatMap(({ requestId, type }) =>
      requestId?.startsWith('dream.') ? [{ requestId, type }] : [],
    )
  return {
    host,
    harness,
    ultimate,
    summaries,
    own,
    ownPause,
    ids,
    record,
    usage,
    requests,
    settle: () => until(events.settled),
    call: { host, conversationId: ultimate, by: { source: 'person' } } as unknown as ActionContext,
    agentCall: {
      host,
      conversationId: ultimate,
      by: { source: 'agent' },
    } as unknown as ActionContext,
    /** @ultimate's newest `dream.*` entry, its model text included. */
    lastAsk: () =>
      harness.commit(async (tx) => {
        const page = await tx.scanEntries({ conversationId: ultimate }, 50)
        return JSON.stringify(page.items.find((entry) => entry.kind.startsWith('dream.')))
      }, context),
    action: (name: keyof typeof automationActions, args: JsonValue = {}) =>
      automationActions[name](args, {
        host,
        conversationId: ultimate,
      } as unknown as ActionContext),
  }
}

it('ships both built-in triggers, each waking @ultimate, and keeps a deletion', async () => {
  const f = await fixture()
  const id = (await f.own())!
  const pause = (await f.ownPause())!
  expect(await f.record(id)).toMatchObject({
    name: AUTOMATION_NAME,
    enabled: true,
    condition: { metric: 'context', of: '@ultimate', above: 70, armed: true },
    subscribers: ['@ultimate'],
  })
  expect(await f.record(pause)).toMatchObject({
    name: PAUSE_NAME,
    enabled: true,
    condition: { of: '@ultimate', above: 50, idleFor: 8 * 3600_000 },
    subscribers: ['@ultimate'],
  })
  // Opening again (a facet reload, a restart) makes no second one.
  await ensureAutomation(f.host)
  expect(await f.ids()).toEqual([id, pause])
  // The user deletes it: it stays deleted.
  await f.action('delete', { id })
  await ensureAutomation(f.host)
  expect(await f.ids()).toEqual([pause])
})

it('adopts its own automation after a lost receipt, and keeps a chapter seed paused or deleted', async () => {
  const f = await fixture()
  const id = (await f.own())!
  await f.action('update', { id, condition: { metric: 'context', of: '@ultimate', above: 80 } })
  await f.action('pause', { id })
  // The create committed but its receipt was lost: its key returns it, not made twice, the user's threshold kept.
  await f.harness.commit(async (tx) => {
    delete (await tx.doc(BuiltInDoc, ROOT_CONVERSATION_ID)).id
  }, context)
  await ensureAutomation(f.host)
  expect(await f.own()).toBe(id)
  expect(await f.ids()).toEqual([id, await f.ownPause()])
  expect(await f.record(id)).toMatchObject({ enabled: false, condition: { above: 80 } })
  // A new chapter whose seed carried it paused makes it paused; one whose seed had it deleted makes none.
  const forget = () =>
    f.harness.commit(async (tx) => {
      const doc = await tx.doc(BuiltInDoc, ROOT_CONVERSATION_ID)
      delete doc.id
      delete doc.deleted
    }, context)
  await f.action('delete', { id })
  await forget()
  await writeJson(`${f.host.chapter.dir}/seed.json`, { builtIn: { enabled: false } })
  await ensureAutomation(f.host)
  const made = (await f.own())!
  expect((await f.record(made)).enabled).toBe(false)
  await f.action('delete', { id: made })
  await forget()
  await writeJson(`${f.host.chapter.dir}/seed.json`, { builtIn: null })
  await ensureAutomation(f.host)
  expect(await f.ids()).toEqual([await f.ownPause()])
})

it('makes the built-ins again in a new chapter with the conditions the user edited', async () => {
  const f = await fixture()
  const id = (await f.own())!
  const pause = (await f.ownPause())!
  await f.action('update', { id, condition: { metric: 'context', of: '@ultimate', above: 22 } })
  await f.action('update', {
    id: pause,
    condition: {
      metric: 'context',
      of: '@ultimate',
      above: 20,
      idleFor: 3600_000,
      cooldownMs: 60_000,
    },
  })
  const prepared = {
    chapter: 'next',
    learned: ['one', 'two', 'three'],
    handoff: 'Open: none.',
    at: 1,
  }
  const seed = await buildSeed(f.host, prepared)
  // The new chapter has neither automation nor ids yet: only its seed.
  for (const item of [id, pause]) await f.action('delete', { id: item })
  await f.harness.commit(async (tx) => {
    for (const doc of [BuiltInDoc, PauseDoc]) delete (await tx.doc(doc, ROOT_CONVERSATION_ID)).id
  }, context)
  await writeJson(`${f.host.chapter.dir}/seed.json`, seed)
  await ensureAutomation(f.host)
  expect(await f.record((await f.own())!)).toMatchObject({
    name: AUTOMATION_NAME,
    condition: { above: 22, cooldownMs: 3600_000 },
  })
  expect(await f.record((await f.ownPause())!)).toMatchObject({
    name: PAUSE_NAME,
    condition: { above: 20, idleFor: 3600_000, cooldownMs: 60_000 },
  })
})

it("asks the user on a built-in's fire instead of dreaming, and Start launches @ultimate's parked handoff", async () => {
  const f = await fixture()
  const id = (await f.own())!
  const pause = (await f.ownPause())!
  const ask = async () => (await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))?.ask
  f.host.harness().resume()
  await f.usage(71)
  await f.settle()
  // The fire opens the ask; @ultimate is asked only to park its handoff, in the fire's own run.
  await until(async () => (await f.requests()).length === 1)
  expect(await f.requests()).toEqual([{ requestId: `dream.asked:${id}:1`, type: 'write' }])
  expect(await f.lastAsk()).toContain('park {handoff}')
  expect(await ask()).toMatchObject({ automation: { id, name: AUTOMATION_NAME } })
  // While it is open, neither built-in asks again.
  expect(await f.harness.commit((tx) => f.host.need(Hold).held(tx, pause), context)).toBe(true)
  expect(await actions.park({ handoff: 'Open: three branches.' }, f.call)).toMatchObject({
    parked: expect.any(Number),
  })
  const waiting = () => f.host.need(DreamApi).waiting(context)
  expect(await waiting()).toBe(1)
  await actions.later({ until: Date.now() + 3600_000 }, f.call)
  expect(await waiting()).toBe(0)
  await actions.later({ idle: true }, f.call)
  expect((await ask())?.snooze).toEqual({ idle: true })
  expect(await waiting()).toBe(1)
  // Start, here by @ultimate in the user's place, sends the parked handoff and closes the ask.
  expect(await actions.start(null, f.agentCall)).toEqual({ requested: true })
  await until(async () => (await f.requests()).length === 2)
  expect((await f.requests())[1].type).toBe('input')
  expect(await f.lastAsk()).toContain('Open: three branches.')
  expect(await f.lastAsk()).toContain('"agent":true')
  expect(await ask()).toBeUndefined()
  await expect(actions.skip(null, f.call)).rejects.toThrow('No dream ask is open')
})

it('keeps the open ask when a second fire passed the hold before the first one opened it', async () => {
  const f = await fixture()
  const id = (await f.own())!
  const pause = (await f.ownPause())!
  // Both fires were queued past the hold; their reactors run one after the other.
  f.host.harness().resume()
  await f.harness.commit((tx) => fired(f.host, tx, id, 1), context)
  await f.harness.commit((tx) => fired(f.host, tx, pause, 1), context)
  expect((await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))?.ask?.automation.id).toBe(
    id,
  )
  await until(async () => (await f.requests()).length === 1)
  expect(await f.requests()).toEqual([{ requestId: `dream.asked:${id}:1`, type: 'write' }])
})

it('holds both built-ins after a dream ran in this chapter, until the user sleeps or stays', async () => {
  const f = await fixture()
  const id = (await f.own())!
  const pause = (await f.ownPause())!
  f.host.harness().resume()
  // A dream branch ran in this chapter and was concluded; nothing is prepared yet.
  await f.harness.commit(async (tx) => {
    const doc = await tx.doc(Next, ROOT_CONVERSATION_ID)
    doc.dream = { branch: 9 as ConversationId, requested: 1 as EntryId, at: Date.now() }
  }, context)
  await f.usage(71)
  await until(async () => (await f.record(id)).condition?.value === 71)
  await f.settle()
  // The crossing counts (it re-arms below 60 as usual) but fires nothing: no wake-up, no dream ask.
  expect(await f.record(id)).toMatchObject({ fires: 0, condition: { armed: false } })
  expect(await f.requests()).toEqual([])
  expect(await f.harness.commit((tx) => f.host.need(Hold).held(tx, pause), context)).toBe(true)
})

it('asks again after the user chose to stay in the chapter a dream ran in', async () => {
  const f = await fixture()
  const id = (await f.own())!
  f.host.harness().resume()
  await f.harness.commit(async (tx) => {
    const doc = await tx.doc(Next, ROOT_CONVERSATION_ID)
    doc.dream = { branch: 9 as ConversationId, requested: 1 as EntryId, at: Date.now() }
  }, context)
  await actions.dismiss(null, f.call)
  await f.usage(71)
  await until(async () => (await f.record(id)).condition?.value === 71)
  await f.settle()
  expect(await f.record(id)).toMatchObject({ fires: 1 })
  await until(async () => (await f.requests()).length === 1)
  expect(await f.requests()).toEqual([{ requestId: `dream.asked:${id}:1`, type: 'write' }])
})

it("asks @ultimate to dream on the user's Dream, prepares the next chapter, and replaces it", async () => {
  const f = await fixture()
  expect(userActions).toEqual(['ready', 'dismiss', 'asleep', 'switch', 'later', 'skip'])
  expect(await actions.start(null, f.call)).toEqual({ requested: true })
  await until(async () => (await f.requests()).length === 1)
  expect((await f.requests())[0].type).toBe('input')
  const ready = {
    chapter: 'fresh-roots',
    learned: ['I learned one.', 'I keep two.', "I'd like three."],
    handoff: 'Open: the preview round.',
  }
  await expect(actions.prepare({ ...ready, learned: ['one'] }, f.call)).rejects.toThrow(
    'learned must be an array of 3 strings',
  )
  await expect(
    actions.prepare({ ...ready, learned: ready.learned.join('\n') }, f.call),
  ).rejects.toThrow('learned must be an array of 3 strings')
  await expect(actions.prepare({ ...ready, chapter: '../escape' }, f.call)).rejects.toThrow(
    'chapter name',
  )
  await expect(actions.prepare({ ...ready, handoff: 'x'.repeat(12_001) }, f.call)).rejects.toThrow(
    'at most 12000',
  )
  const first = await actions.prepare(ready, f.call)
  expect(first).toMatchObject({ ...ready, unmentioned: [] })
  // Its card is a passive write: @ultimate's running turn reads it.
  await until(async () => (await f.requests()).length === 2)
  expect((await f.requests())[1]).toEqual({
    requestId: `dream.prepared:${first.at}`,
    type: 'write',
  })
  expect(await f.lastAsk()).not.toContain('does not name')
  // Open work the handoff leaves out is named back, in the answer and on the card's model text.
  f.summaries.push(
    { id: 40 as ConversationId, title: 'Preview round', label: 'coordinator', busy: false },
    { id: 41 as ConversationId, title: 'Side chat', label: 'side-chat', busy: false },
  )
  const second = await actions.prepare(
    { ...ready, chapter: 'second-try', handoff: 'Open: the preview round (#40).' },
    f.call,
  )
  expect(second.unmentioned).toEqual(['#41 Side chat'])
  expect(await f.lastAsk()).toContain(
    'The handoff does not name this open work: #41 Side chat. Say in it what each needs',
  )
  const { unmentioned: _, uncarried: __, ...stored } = second
  expect((await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))?.prepared).toEqual(stored)
})

it('names the automations the next chapter will not recreate by itself when preparing it', async () => {
  const f = await fixture()
  const signal = new AbortController().signal
  const create = (args: JsonValue) => f.host.invoke('automations', 'create', args, signal)
  const reminder = (await create({
    name: 'Check the deploy',
    schedule: 'at 2099-01-02T15:00:00Z',
    subscribers: [f.ultimate],
  })) as { id: string }
  await create({ name: 'Standup', schedule: 'every 1d', subscribers: ['@ultimate'] })
  await create({ name: 'Read the queue', schedule: 'every 1d', prompt: 'Read it.' })
  const prepared = await actions.prepare(
    { chapter: 'fresh-roots', learned: ['One.', 'Two.', 'Three.'], handoff: 'Open: nothing.' },
    f.call,
  )
  const named = `${reminder.id} Check the deploy (at 2099-01-02T15:00:00.000Z; wakes conversation ids only)`
  expect(prepared.uncarried).toEqual([named])
  expect(await f.lastAsk()).toContain(
    `These automations do not carry over by themselves, so the new chapter only gets a to-do to recreate each: ${named}.`,
  )
})

it("marks the branch a dream request's turn started as the dream, and asks @ultimate to prepare on Fall asleep", async () => {
  const f = await fixture()
  const append = (kind: string, model?: { stopReason: string }) =>
    f.harness.commit(
      async (tx) =>
        (
          await tx.appendEntry(f.ultimate, {
            kind,
            ...(model
              ? {
                  model: [
                    {
                      role: 'assistant',
                      content: [],
                      stopReason: model.stopReason,
                    } as never,
                  ],
                }
              : {}),
          })
        ).id as number,
      context,
    )
  const mark = (id: number, call: number, by: number = f.ultimate) =>
    f.harness.commit(
      (tx) => branched(tx, { id: id as ConversationId, by, call: call as EntryId, at: 1000 + id }),
      context,
    )
  const dreamOf = async () => (await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))?.dream
  // An ordinary branch, with no dream request in its turn, is not a dream.
  await mark(900, await append('pi.assistant', { stopReason: 'toolUse' }))
  expect(await dreamOf()).toBeUndefined()
  const requested = await append('dream.requested')
  await append('pi.assistant', { stopReason: 'toolUse' })
  const call = await append('pi.assistant', { stopReason: 'toolUse' })
  // Started by another conversation in the same moment: not @ultimate's dream.
  await mark(901, call, 77)
  expect(await dreamOf()).toBeUndefined()
  await mark(902, call)
  expect(await dreamOf()).toEqual({ branch: 902, requested, at: 1902 })
  // A later turn's branch, after @ultimate's answer ended the dream turn, leaves the dream as it was.
  await append('pi.assistant', { stopReason: 'stop' })
  await mark(903, await append('pi.assistant', { stopReason: 'toolUse' }))
  expect((await dreamOf())?.branch).toBe(902)
  // Fall asleep asks @ultimate to prepare, as an input that wakes it.
  const { asked } = await actions.ready(null, f.call)
  expect((await dreamOf())?.asked).toBe(asked)
  await until(async () => (await f.requests()).length === 1)
  expect(await f.requests()).toEqual([{ requestId: `dream.ready:${asked}`, type: 'input' }])
})

it('marks the branch as the dream when its call is a retry after an errored reply', async () => {
  const f = await fixture()
  const append = (kind: string, stopReason?: string) =>
    f.harness.commit(
      async (tx) =>
        (
          await tx.appendEntry(f.ultimate, {
            kind,
            ...(stopReason
              ? { model: [{ role: 'assistant', content: [], stopReason } as never] }
              : {}),
          })
        ).id as number,
      context,
    )
  const requested = await append('dream.requested')
  await append('pi.assistant', 'error')
  const call = await append('pi.assistant', 'toolUse')
  await f.harness.commit(
    (tx) =>
      branched(tx, { id: 904 as ConversationId, by: f.ultimate, call: call as EntryId, at: 1904 }),
    context,
  )
  expect((await f.harness.snapshot(Next, ROOT_CONVERSATION_ID, context))?.dream).toEqual({
    branch: 904,
    requested,
    at: 1904,
  })
})

it('reads tool numbers from the trace, with unused tools and frequent errors', async () => {
  const file = join(await temp(), 'trace.sqlite')
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE calls (id TEXT, at REAL, ms REAL, kind TEXT, name TEXT, ok INTEGER, error TEXT, args TEXT, conversation INTEGER, entry INTEGER)',
  )
  const insert = db.prepare('INSERT INTO calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  insert.run('1', 100, 10, 'tool', 'edit', 1, null, null, null, null)
  insert.run(
    '2',
    200,
    30,
    'tool',
    'edit',
    0,
    'Could not find the exact text',
    '{"path":"a.ts"}',
    7,
    42,
  )
  insert.run('3', 300, 5, 'tool', 'read', 1, null, null, null, null)
  insert.run('4', 50, 5, 'action', 'dream/stats', 1, null, null, null, null)
  const cause =
    'RangeError: store("t") value has 384250 characters of JSON, more than the limit of 262144.'
  insert.run(
    '5',
    400,
    40,
    'tool',
    'codemode',
    0,
    `Script failed\nOutput:\n${'x'.repeat(200)}\nScript error:\n${cause}`,
    null,
    8,
    43,
  )
  db.close()
  expect(toolStats(file, ['edit', 'read', 'notify'])).toEqual({
    since: 100,
    calls: 4,
    tools: [
      { name: 'edit', calls: 2, failed: 1, avgMs: 20 },
      { name: 'codemode', calls: 1, failed: 1, avgMs: 40 },
      { name: 'read', calls: 1, failed: 0, avgMs: 5 },
    ],
    unused: ['notify'],
    errors: [
      {
        name: 'codemode',
        error: `Script error: ${cause}`,
        count: 1,
        examples: [{ at: '#8/43' }],
      },
      {
        name: 'edit',
        error: 'Could not find the exact text',
        count: 1,
        examples: [{ at: '#7/42' }],
      },
    ],
  })
  expect(toolStats(join(await temp(), 'none.sqlite'), ['read']).unused).toEqual(['read'])
})

it("groups errors by their first line and keeps each tool's own, however often bash fails", async () => {
  const file = join(await temp(), 'trace.sqlite')
  const db = new DatabaseSync(file)
  db.exec(
    'CREATE TABLE calls (id TEXT, at REAL, ms REAL, kind TEXT, name TEXT, ok INTEGER, error TEXT, args TEXT, conversation INTEGER, entry INTEGER)',
  )
  const insert = db.prepare('INSERT INTO calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  let id = 0
  const fail = (name: string, error: string) =>
    insert.run(String(++id), id, 1, 'tool', name, 0, error, null, 9, id)
  for (let code = 1; code <= 25; code++)
    for (let time = 0; time < 30 - code; time++) fail('bash', `Command exited with code ${code}`)
  for (const [wall, at] of [
    ['0.1', '4:29'],
    ['0.3', '9:12'],
  ])
    fail(
      'codemode',
      `Script failed\nWall time ${wall} seconds\nOutput:\n\nScript error:\nTypeError: value is not iterable\n    at <anonymous> (codemode.js:${at})`,
    )
  fail('mcp', 'Invalid regular expression: /(?i)slack/i: Invalid group')
  db.close()
  const { errors } = toolStats(file, [])
  expect(errors.filter((group) => group.name === 'bash').map((group) => group.error)).toEqual(
    [1, 2, 3, 4, 5].map((code) => `Command exited with code ${code}`),
  )
  expect(errors.find((group) => group.name === 'codemode')).toEqual({
    name: 'codemode',
    error: 'Script error: TypeError: value is not iterable',
    count: 2,
    examples: [{ at: `#9/${id - 1}` }, { at: `#9/${id - 2}` }],
  })
  expect(errors.at(-1)).toMatchObject({ name: 'mcp', count: 1 })
})
