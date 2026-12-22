import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import type { JsonValue } from '@earendil-works/chord/json'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { afterEach, expect, it, vi } from 'vitest'
import { configure, defineTask } from '@earendil-works/pi-durable'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, JsonObject } from '@earendil-works/pi-durable'
import { context, prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Standing } from '../../subagents/api.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'
import { Prompts, showPrompt } from '../prompts.ts'
import automations, { actions, Automations } from '../server.ts'
import type { Automation } from '../server.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { SubagentsService } from '../../subagents/api.ts'
import { apis, eventHost, openers, temp, until as waitFor } from '../../../test/helpers.ts'

// Advance scheduler time while the shared helper measures IO against a real deadline.
const until = (test: () => boolean | Promise<boolean>, timeout = 7000) =>
  waitFor(test, timeout, () => vi.advanceTimersByTimeAsync(50))

const hosts: OpenHost[] = []
const lifecycles: ReturnType<typeof openers>[] = []
afterEach(async () => {
  for (const lifecycle of lifecycles.splice(0)) await lifecycle.close()
  for (const host of hosts.splice(0)) await host.close()
  vi.useRealTimers()
})
async function fixture() {
  const provided = new Map<string, unknown>()
  const root = await temp('ultimate-automations-')
  const userHome = await temp()
  const prepared = await prepareHarness({
    ultimateRoot: root,
    userHome,
    home: join(root, 'home'),
    faux: fauxProvider(),
  })
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  let opened: OpenHost
  const notices: string[] = []
  const resources = new Map<string, unknown>()
  const lifecycle = openers()
  lifecycles.push(lifecycle)
  const host = {
    ...prepared,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    ...eventHost(() => opened.harness, 'automations'),
    onOpen: lifecycle.onOpen,
    notice: (message: string) => void notices.push(message),
    onClose: () => {},
    projectSetup: async () => ({ decision: false }),
    projectSettings: async () => ({}),
    harness: () => opened.harness,
    metadata: Metadata,
    ...apis(provided),
  }
  provided.set('subagents', {
    standing: async () => ROOT_CONVERSATION_ID,
  } satisfies Partial<SubagentsService>)
  provided.set('workspaces', { doc: Workspaces })
  const extension = automations(host as unknown as Parameters<typeof automations>[0])
  prepared.registry.install(extension)
  const route: FauxResponseFactory = (transcript) => {
    prepared.faux!.appendResponses([route])
    const last = transcript.messages.findLast((m) => m.role !== 'system')!
    const text =
      typeof last.content === 'string'
        ? last.content
        : last.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
    if (last.role === 'user' && text.startsWith('AUTOMATION '))
      return fauxAssistantMessage([fauxToolCall('automation', JSON.parse(text.slice(11)))], {
        stopReason: 'toolUse',
      })
    return fauxAssistantMessage([fauxText('OK')])
  }
  prepared.faux!.setResponses([route])
  opened = await prepared.open()
  hosts.push(opened)
  const action = async (
    name: keyof typeof actions,
    args: JsonValue = {},
    conversationId?: number,
  ): Promise<unknown> =>
    actions[name](args, {
      host,
      conversationId,
      by: { source: 'agent' },
    } as unknown as ActionContext)
  const records = async () =>
    Object.values((await opened.harness.snapshot(Automations, context))?.automations ?? {})
  const subscriber = () =>
    opened.harness.commit(async (tx) => {
      const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, child.id, {})
      return child.id
    }, context)
  const fired = async (id: ConversationId) =>
    (await (await opened.harness.conversation(id, context))!.context(context)).entries.filter(
      (e) => e.conversationId === id && e.kind === 'automations.fired',
    )
  return {
    prepared,
    provided,
    notices,
    userHome,
    get opened() {
      return opened
    },
    open: () => lifecycle.open(),
    close: () => lifecycle.close(),
    action,
    records,
    subscriber,
    fired,
    async reopen() {
      if (hosts.includes(opened)) {
        await opened.close()
        hosts.splice(hosts.indexOf(opened), 1)
      }
      opened = await prepared.open()
      hosts.push(opened)
    },
    async shut() {
      await opened.close()
      hosts.splice(hosts.indexOf(opened), 1)
    },
  }
}

it('fires a schedule into its subscriber and supports pause, run and delete', async () => {
  const f = await fixture()
  const target = await f.subscriber()
  const a = (await f.action('create', {
    name: 'Wake',
    schedule: 'every 2s',
    subscribers: [target],
  })) as Automation
  await until(async () => (await f.fired(target)).length > 0)
  await f.action('pause', { id: a.id })
  expect((await f.fired(target))[0].data).toEqual({ id: a.id, name: 'Wake', text: '' })
  const fires = (await f.records())[0].fires
  expect(fires).toBeGreaterThan(0)
  await vi.advanceTimersByTimeAsync(2200)
  expect((await f.records())[0].fires).toBe(fires)
  await f.action('run', { id: a.id })
  expect((await f.records())[0].fires).toBe(fires + 1)
  await f.action('delete', { id: a.id })
  expect(await f.records()).toEqual([])
})

it("lists in each conversation's prompt only the automations that concern it", async () => {
  // A coordinator's one-shot used to change every running conversation's prompt, breaking their caches.
  const f = await fixture()
  const [a, b] = [await f.subscriber(), await f.subscriber()]
  const section = async (conversationId: ConversationId) => {
    const agent = await (await f.opened.harness.conversation(conversationId, context))!.agent(
      context,
    )
    return agent.sections
      .find((s) => s.key === 'automations')!
      .render({ conversationId, agent, env: undefined, shown: {}, read: f.opened.harness }, context)
  }
  const before = await section(b)
  await f.action('create', { name: 'Recheck', schedule: 'in 30m', subscribers: [a] }, a)
  expect(await section(a)).toContain('Recheck')
  expect(await section(b)).toBe(before)
})

it('wakes a promptless schedule fire without a dangling colon, naming the schedule', async () => {
  // The wake used to read `Automation A1 "Watch" fired: ` with an empty body.
  const f = await fixture()
  const target = await f.subscriber()
  const a = (await f.action('create', {
    name: 'Watch',
    schedule: 'every 30m',
    subscribers: [target],
  })) as Automation
  await f.action('run', { id: a.id })
  await until(async () => (await f.fired(target)).length === 1)
  expect((await f.fired(target))[0].model?.[0]?.content).toBe(
    `Automation ${a.id} "Watch" fired (Every 30 minutes)`,
  )
})

it('names who set it up in the fire and keeps the last fires with their recipients', async () => {
  const f = await fixture()
  const target = await f.subscriber()
  const a = (await f.action(
    'create',
    { name: 'Watch', schedule: 'every 30m', subscribers: [target] },
    1,
  )) as Automation
  for (let fire = 0; fire < 12; fire++) await f.action('run', { id: a.id })
  await until(async () => (await f.fired(target)).length === 12)
  const text = `Automation ${a.id} "Watch" fired (Every 30 minutes) · set up by #1`
  expect((await f.fired(target))[0].model?.[0]?.content).toBe(text)
  const record = async () => (await f.records()).find((each) => each.id === a.id)!
  await until(async () => (await record()).history!.every((fire) => fire.to.length))
  expect((await record()).createdBy).toBe(1)
  expect((await record()).history).toHaveLength(10)
  expect((await record()).history![0]).toMatchObject({ fire: 12, text, to: [target] })
})

it('tells a woken branch that an empty answer sends nothing to its starter', async () => {
  // A monitor branch sent "No change." to its starter every 30 minutes for hours: nothing told it that ending with no text stays quiet.
  const f = await fixture()
  const target = await f.subscriber()
  f.provided.set('workspaces.branches', {
    starter: async (id: ConversationId) => (id === target ? 34 : undefined),
  })
  const a = (await f.action('create', {
    name: 'Watch',
    schedule: 'every 30m',
    subscribers: [target],
  })) as Automation
  await f.action('run', { id: a.id })
  await until(async () => (await f.fired(target)).length === 1)
  expect((await f.fired(target))[0].model?.[0]?.content).toBe(
    `Automation ${a.id} "Watch" fired (Every 30 minutes)\nYour final answer reaches #34. When nothing needs its attention, end your turn with no text: an empty answer sends nothing.`,
  )
})

it('skips the recorded lander conversation whatever its label says', async () => {
  const f = await fixture()
  const [lander, other] = await f.opened.harness.commit(async (tx) => {
    const made = []
    for (const label of ['release gate', undefined]) {
      const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, child.id, {})
      if (label) (await tx.doc(Metadata, child.id)).label = label
      made.push(child.id)
    }
    ;(await tx.doc(Workspaces, ROOT_CONVERSATION_ID)).landerConversations['/repo'] = made[0]
    return made
  }, context)
  const a = (await f.action('create', {
    name: 'Wake',
    schedule: 'every 2s',
    subscribers: [lander, other],
  })) as Automation
  await until(async () => (await f.fired(other)).length > 0)
  await f.action('pause', { id: a.id })
  expect(await f.fired(lander)).toEqual([])
  // History named the skipped lander as a recipient when it resolved them at fire time instead of at delivery.
  await until(async () =>
    (await f.records()).find((each) => each.id === a.id)!.history!.every((fire) => fire.to.length),
  )
  for (const fire of (await f.records()).find((each) => each.id === a.id)!.history!)
    expect(fire.to).toEqual([other])
})

it('fires nothing while the host is paused and catches up once after Play', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Report',
    schedule: 'every 2s',
    subscribers: [await f.subscriber()],
  })) as Automation
  await until(async () => !!(await f.records())[0].nextAt)
  // The host's pause holds Pi's scheduler; an automation fire is a scheduler task, so it starts nothing.
  f.opened.harness.hold()
  await vi.advanceTimersByTimeAsync(5000)
  expect((await f.records())[0].fires).toBe(0)
  f.opened.harness.release()
  await waitFor(async () => (await f.records())[0].fires > 0)
  await f.action('pause', { id: a.id })
  // One missed fire, not one per period the pause lasted.
  expect((await f.records())[0].fires).toBe(1)
})

it('catches up a missed fire exactly once after reopening', async () => {
  const f = await fixture()
  const target = await f.subscriber()
  await f.action('create', {
    name: 'Once',
    schedule: new Date(Date.now() + 1200).toISOString(),
    subscribers: [target],
  })
  await until(async () => !!(await f.records())[0].nextAt)
  await f.shut()
  await vi.advanceTimersByTimeAsync(1500)
  await f.reopen()
  await until(async () => (await f.fired(target)).length === 1)
  await f.reopen()
  await vi.advanceTimersByTimeAsync(300)
  const a = (await f.records())[0]
  expect(a.fires).toBe(1)
  expect(a.enabled).toBe(false)
  expect(await f.fired(target)).toHaveLength(1)
})

it('refuses resuming a spent one-shot through the action', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Spent',
    schedule: 'in 1s',
    subscribers: [await f.subscriber()],
  })) as Automation
  await until(async () => (await f.records())[0].fires === 1, 3000)
  await expect(f.action('resume', { id: a.id })).rejects.toThrow('update the time first')
  expect((await f.records())[0].fires).toBe(1)
  expect((await f.records())[0].enabled).toBe(false)
})

it('uses fire history to skip the repeated cron hour', async () => {
  const f = await fixture()
  vi.setSystemTime(new Date('2026-10-25T00:29:59Z'))
  const a = (await f.action('create', {
    name: 'Wake',
    schedule: 'cron "30 2 * * *" Europe/Vienna',
    subscribers: [1],
  })) as Automation
  await until(async () => (await f.records())[0].fires === 1)
  await until(async () => (await f.records())[0].nextAt === Date.parse('2026-10-26T01:30:00Z'))
  expect((await f.records())[0].fires).toBe(1)
  await f.action('pause', { id: a.id })
})

it('validates one trigger and its subscribers before creating records, defaulting to the caller', async () => {
  const f = await fixture()
  await expect(f.action('create', { name: 'Missing' }, 1)).rejects.toThrow('Exactly one')
  await expect(
    f.action('create', { name: 'Both', schedule: 'every 1d', event: { name: 'x' } }, 1),
  ).rejects.toThrow('Exactly one')
  await expect(f.action('create', { name: 'No one', schedule: 'every 1d' })).rejects.toThrow(
    'subscribers are required',
  )
  await expect(
    f.action('create', { name: 'Bad target', schedule: 'every 1d', subscribers: [99999] }),
  ).rejects.toThrow('Unknown subscriber')
  expect(await f.records()).toEqual([])
  const caller = await f.subscriber()
  const a = (await f.action(
    'create',
    { name: 'Default', schedule: 'every 1d' },
    caller,
  )) as Automation
  expect(a.subscribers).toEqual([caller])
})

it('replaces subscribers on update instead of dropping them', async () => {
  // An automation updated with subscribers: ["@ultimate"] kept none, so its runs reached no one.
  const f = await fixture()
  const [first, second] = await f.opened.harness.commit(async (tx) => {
    const made = []
    for (let i = 0; i < 2; i++) {
      const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, child.id, {})
      made.push(child.id)
    }
    return made
  }, context)
  const a = (await f.action('create', {
    name: 'Briefing',
    schedule: 'every 1d',
    subscribers: [first],
  })) as Automation
  const added = (await f.action('update', {
    id: a.id,
    subscribers: [`#${first}`, second],
  })) as Automation
  expect(added.subscribers).toEqual([first, second])
  await expect(f.action('update', { id: a.id, subscribers: [99999] })).rejects.toThrow(
    'Unknown subscriber',
  )
  const [kept] = await f.records()
  expect(kept.subscribers).toEqual([first, second])
})

it('preserves the next interval fire on rename, even when the same schedule is supplied', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Before',
    schedule: 'every 1d',
    subscribers: [await f.subscriber()],
  })) as Automation
  await vi.advanceTimersByTimeAsync(50)
  const renamed = (await f.action('update', {
    id: a.id,
    name: 'After',
    schedule: 'every 1d',
  })) as Automation
  expect(renamed.nextAt).toBe(a.nextAt)
  const changed = (await f.action('update', { id: a.id, schedule: 'every 2d' })) as Automation
  expect(changed.nextAt).toBeGreaterThan(a.nextAt!)
})

it('names the next fire in UTC and from now in the tool receipt and list', async () => {
  const f = await fixture()
  vi.setSystemTime(Date.parse('2026-11-19T19:00:00Z'))
  const receipt = async (args: JsonObject) => {
    const conversation = f.opened.root
    const results = async () =>
      (await conversation.context(context)).entries.filter(
        (entry) => entry.kind === 'pi.tool-result',
      )
    const before = (await results()).length
    await conversation.submit(
      { type: 'input', content: `AUTOMATION ${JSON.stringify(args)}` },
      context,
    )
    await until(async () => (await results()).length > before)
    const result = (await results()).at(-1)!.model![0] as unknown as {
      content: { text: string }[]
    }
    return result.content.map((part) => part.text).join('')
  }
  expect(
    await receipt({ action: 'create', name: 'Daily', schedule: 'cron "0 13 * * *" UTC' }),
  ).toContain('At 13:00 (UTC) — next: 2026-11-20T13:00:00Z, in 18h — enabled')
  expect(await receipt({ action: 'create', name: 'Soon', schedule: 'every 90m' })).toContain(
    'next: 2026-11-19T20:30:00Z, in 1h 30m',
  )
  expect(await receipt({ action: 'create', name: 'Later', schedule: 'in 3d' })).toContain(
    'next: 2026-11-22T19:00:00Z, in 3d',
  )
  expect(await receipt({ action: 'pause', id: 'A2' })).not.toContain('next:')
  const list = (await receipt({ action: 'list' })).split('\n')
  expect(list).toHaveLength(3)
  expect(list[0]).toContain('next: 2026-11-20T13:00:00Z')
  expect(list[1]).not.toContain('next:')
  expect(list[2]).toContain('next: 2026-11-22T19:00:00Z')
})

it('keeps built-ins in place by key at open: the user’s pause, records of removed kinds gone', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    const ledger = await tx.doc(Automations)
    const old = (id: string, extra: JsonObject) =>
      ({
        id,
        name: `Old ${id}`,
        enabled: true,
        createdAt: 0,
        updatedAt: 0,
        subscribers: ['@ultimate'],
        fires: 0,
        runs: [],
        ...extra,
      }) as unknown as Automation
    ledger.automations.A1 = old('A1', { script: { ask: 'Watch', once: true, state: 'running' } })
    ledger.automations.A2 = old('A2', { prompt: 'Report', schedule: { kind: 'every', ms: 60_000 } })
    ledger.automations.A3 = old('A3', {
      condition: {
        metric: 'context',
        of: '@ultimate',
        above: 50,
        idleFor: 1,
        armed: true,
        cooldownMs: 0,
      },
    })
    ledger.automations.A4 = old('A4', {
      key: 'goal.reminder:1',
      schedule: { kind: 'every', ms: 60_000 },
    })
    ledger.automations.A5 = old('A5', {
      key: 'caller:1',
      schedule: { kind: 'every', ms: 60_000 },
      recentFires: [1],
    })
    ledger.automations.A6 = old('A6', { event: { name: 'automations.escalated', sinceEvent: 0 } })
    ledger.automations.A8 = old('A8', { event: { name: 'health.changed', sinceEvent: 0 } })
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = 5 as ConversationId
    ledger.automations.A7 = {
      ...old('A7', { schedule: { kind: 'every', ms: 14 * 86_400_000 } }),
      name: 'Cleanup',
      enabled: false,
      subscribers: [5 as ConversationId],
    }
  }, context)
  await f.open()
  const ids = async () => (await f.records()).map((a) => [a.id, a.enabled])
  expect(await ids()).toEqual([
    ['A5', true],
    ['cleanup', false],
    ['night-watch', false],
    ['compaction-nudge', true],
  ])
  expect((await f.records())[0]).not.toHaveProperty('recentFires')
  expect((await f.records())[0]).not.toHaveProperty('key')
  expect(f.notices).toEqual([
    expect.stringContaining('A1 Old A1, A2 Old A2, A3 Old A3, A4 Old A4, A6 Old A6, A8 Old A8'),
  ])
  await f.action('resume', { id: 'cleanup' })
  await f.action('pause', { id: 'cleanup' })
  await f.action('pause', { id: 'compaction-nudge' })
  await f.close()
  await f.open()
  expect(await ids()).toEqual([
    ['A5', true],
    ['cleanup', false],
    ['night-watch', false],
    ['compaction-nudge', false],
  ])
  expect(f.notices).toHaveLength(1)
  await f.action('resume', { id: 'night-watch' })
  await f.action('delete', { id: 'cleanup' })
  await f.close()
  await f.open()
  expect(await ids()).toEqual([
    ['A5', true],
    ['night-watch', true],
    ['compaction-nudge', false],
    ['cleanup', true],
  ])
})

it('keeps a v2 custom prompt automation across a restart while a v1 string prompt is removed', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    const ledger = await tx.doc(Automations)
    const base = {
      enabled: true,
      createdAt: 0,
      updatedAt: 0,
      subscribers: ['@ultimate'],
      fires: 0,
      runs: [],
    }
    ledger.automations.A1 = {
      ...base,
      id: 'A1',
      name: 'Old',
      prompt: 'Report',
      schedule: { kind: 'every', ms: 60_000 },
    } as unknown as Automation
    ledger.automations.A2 = {
      ...base,
      id: 'A2',
      name: 'Custom',
      prompt: { title: 'Report', actions: [] },
      schedule: { kind: 'every', ms: 60_000 },
    } as unknown as Automation
  }, context)
  await f.open()
  const ids = async () => (await f.records()).map((a) => a.id)
  expect(await ids()).toContain('A2')
  expect(await ids()).not.toContain('A1')
  await f.close()
  await f.open()
  expect(await ids()).toContain('A2')
})

it('drops the key-less Dream context automations of v1 and keeps one the user made', async () => {
  const f = await fixture()
  await f.opened.harness.commit(async (tx) => {
    const ledger = await tx.doc(Automations)
    for (const [id, name] of [
      ['A1', 'Dream before compaction'],
      ['A2', 'Dream after a pause'],
      ['A3', 'Context alert'],
    ])
      ledger.automations[id] = {
        id,
        name,
        enabled: true,
        createdAt: 0,
        updatedAt: 0,
        subscribers: ['@ultimate'],
        fires: 0,
        condition: { metric: 'context', of: '@ultimate', above: 70, armed: true },
      }
  }, context)
  await f.open()
  const ids = (await f.records()).map((a) => a.id)
  expect(ids).toContain('A3')
  expect(ids).not.toContain('A1')
  expect(ids).not.toContain('A2')
  expect(f.notices[0]).toContain('A1 Dream before compaction, A2 Dream after a pause.')
})

it('delivers a pending v1 fire once and retires v1 escalations and script output', async () => {
  const f = await fixture()
  const to = await f.subscriber()
  const v1 = defineTask<JsonObject, { phase: 'deliver' }, null>({
    name: 'ultimate.automation-delivery',
    version: 1,
    initial: () => ({ phase: 'deliver' }),
    phases: {},
    abort: async () => {},
  } as never)
  const sub = { id: 'A5', name: 'Kept', fires: 1, enabled: true, subscribers: [to] }
  const schedule = { kind: 'every', ms: 3_600_000 }
  const inputs = [
    { kind: 'fired', sub: { ...sub, schedule }, event: 1, text: 'from v1', targets: [to] },
    { kind: 'escalated', sub: { ...sub, schedule }, event: 2, text: 'old', targets: [to] },
    { kind: 'fired', sub: { ...sub, script: {} }, event: 3, text: 'old', targets: [to] },
  ]
  const ids = await f.opened.harness.commit(async (tx) => {
    const created = []
    for (const input of inputs)
      created.push(
        await tx.createTask(v1, input, {
          ownership: { kind: 'conversation' },
          conversationId: ROOT_CONVERSATION_ID,
          background: true,
        }),
      )
    return created
  }, context)
  await f.open()
  for (const id of ids)
    expect((await f.opened.harness.waitForTask(id, context)).state.outcome.status).toBe('completed')
  await f.close()
  await f.reopen()
  await f.open()
  expect((await f.fired(to)).map((entry) => entry.data)).toMatchObject([
    { id: 'A5', text: 'from v1' },
  ])
})

it('keeps compaction-nudge as an editable built-in: 40% by default, the edited percent across a restart, only ever for @ultimate', async () => {
  const f = await fixture()
  await f.open()
  const nudge = async () => (await f.records()).find((a) => a.id === 'compaction-nudge')
  expect((await nudge())!.condition).toMatchObject({ of: '@ultimate', above: 40 })
  await f.action('update', {
    id: 'compaction-nudge',
    condition: { metric: 'context', of: '@ultimate', above: 25 },
  })
  await f.close()
  await f.open()
  expect((await nudge())!.condition).toMatchObject({ of: '@ultimate', above: 25 })
  await expect(
    f.action('update', {
      id: 'compaction-nudge',
      condition: { metric: 'context', of: '#1', above: 25 },
    }),
  ).rejects.toThrow('watches only @ultimate')
})

it('narrows a stored nudge for every agent to @ultimate, closing only its bars elsewhere', async () => {
  const f = await fixture()
  const main = await f.subscriber()
  const triage = await f.subscriber()
  await f.open()
  await f.close()
  const custom = { id: 'A1', name: 'Custom' }
  const nudge = { id: 'compaction-nudge', name: 'Compaction nudge' }
  const prompt = { title: 'Context at 40%', actions: [{ label: 'Compact now', text: 'Compact.' }] }
  const history = [{ fire: 1, at: 1, text: 'Context at 40%', to: [triage] }]
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = main
    Object.assign((await tx.doc(Automations)).automations['compaction-nudge'], {
      enabled: false,
      fires: 1,
      history,
      condition: { metric: 'context', of: '*', above: 25, armed: true, nudged: [main, triage] },
    })
    for (const id of [main, triage])
      for (const a of [custom, nudge]) await showPrompt(tx, id, a, prompt)
  }, context)
  await f.open()
  const shown = async (id: ConversationId) =>
    (await f.opened.harness.snapshot(Prompts, id, context))!.prompts.map((each) => each.id)
  expect(await shown(main)).toEqual(['A1', 'compaction-nudge'])
  expect(await shown(triage)).toEqual(['A1'])
  expect((await f.records()).find((a) => a.id === 'compaction-nudge')).toMatchObject({
    enabled: false,
    fires: 1,
    history,
    condition: { of: '@ultimate', above: 25, nudged: [main] },
  })
})
