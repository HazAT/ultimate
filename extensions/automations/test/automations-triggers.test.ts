import { fauxProvider, fauxAssistantMessage, fauxText } from '@earendil-works/pi-ai/providers/faux'
import {
  AgentDoc,
  configure,
  defineExtension,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import type { JsonValue } from '@earendil-works/chord/json'
import { afterEach, expect, it, vi } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { Metadata } from '../../../server/metadata.ts'
import { defineEvent } from '../../../shared/events.ts'
import { ContextUsageDoc } from '../../conversations/api.ts'
import { Standing } from '../../subagents/api.ts'
import type { SubagentsService } from '../../subagents/api.ts'
import { createChild } from '../../subagents/children.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'
import { answers, submitAfter, SubmitAfter } from '../../conversations/submit.ts'
import automations, { actions, Automations } from '../server.ts'
import type { Automation } from '../types.shared.ts'
import { Prompts } from '../prompts.ts'
import type { AutomationsService } from '../api.ts'
import { Applied } from '../../update/refs.ts'
import {
  temp,
  eventHost,
  until,
  apis,
  openers,
  createTestExtensionHost,
} from '../../../test/helpers.ts'

const Changed = defineEvent<{ provider: string; state: string }>('health.changed')

const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
  vi.useRealTimers()
})

async function fixture({ nudge = false } = {}) {
  const root = await temp('ultimate-triggers-')
  const prepared = await prepareHarness({
    ultimateRoot: root,
    userHome: root,
    home: root,
    faux: fauxProvider(),
  })
  let opened: OpenHost
  const events = eventHost(() => opened.harness, 'automations')
  const resources = new Map<string, unknown>()
  const lifecycle = openers()
  let fail = false
  let rolledBack = false
  const send = vi.fn<() => Promise<object>>(async () => ({}))
  const services = apis(
    new Map<string, unknown>([
      [
        'messages',
        {
          send,
          answerText: async () => '',
        },
      ],
      ['workspaces', { doc: Workspaces }],
      ['conversations', { submitAfter }],
    ]),
  )
  const host = createTestExtensionHost({
    ...prepared,
    ...events,
    react: ((name, tokens, handler) =>
      events.react(name, tokens, async (tx, event) => {
        await handler(tx, event)
        if (fail) {
          fail = false
          rolledBack = true
          throw new Error('Rollback after fire')
        }
      })) satisfies ExtensionHost['react'],
    harness: () => opened.harness,
    metadata: Metadata,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    onOpen: lifecycle.onOpen,
    ...services,
    extensions: () => [{ name: 'subagents', enabled: true }],
    projectSetup: async () => ({ decision: false }),
    projectSettings: async () => ({}),
    notice: (message: string) => {
      throw new Error(message)
    },
  })
  services.provided.set('subagents', {
    residents: async () => [{ name: 'ultimate', description: '' }],
    // As the real one: the standing agent's conversation of the moment, the fixture's target before one is recorded.
    standing: async (name: string) =>
      name === 'ultimate'
        ? ((await opened.harness.snapshot(Standing, ROOT_CONVERSATION_ID, context))?.ultimate ??
          target)
        : undefined,
    createChild: (tx: Tx, options: Parameters<SubagentsService['createChild']>[1]) =>
      createChild(host, tx, options),
  })
  prepared.registry.install(automations(host))
  const { Announce, announce } = answers(host)
  prepared.registry.install(
    defineExtension({ name: 'conversations', tasks: [SubmitAfter, Announce], hooks: [announce] }),
  )
  const owner = eventHost(() => opened.harness, 'update')
  const ownerLifecycle = openers()
  const service = services.provided.get('automations') as AutomationsService
  ownerLifecycle.onOpen(async (ownerOpened) => {
    ownerOpened.defer(
      service.trigger({ event: Applied, description: 'An update was applied', fields: {} }),
    )
    ownerOpened.defer(
      service.trigger({
        event: Changed,
        description: 'Provider health changed',
        fields: { provider: 'Provider name', state: 'ok | failing | unknown' },
      }),
    )
  })
  owner.react('automations', [Applied, Changed], (tx, event) => service.matched(tx, event))
  const answer = () => {
    prepared.faux!.appendResponses([answer])
    return fauxAssistantMessage([fauxText('OK')])
  }
  prepared.faux!.setResponses([answer])
  opened = await prepared.open()
  const target = await opened.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    return child.id
  }, context)
  await lifecycle.open()
  if (!nudge)
    await actions.pause({ id: 'compaction-nudge' }, {
      host,
      by: { source: 'agent' },
    } as unknown as ActionContext)
  await events.start()
  await ownerLifecycle.open()
  await owner.start()
  closes.push(async () => {
    await owner.stop()
    await ownerLifecycle.close()
    await events.stop()
    await lifecycle.close()
    await opened.close()
  })
  const action = (name: keyof typeof actions, args: JsonValue = {}) =>
    actions[name](args, {
      host,
      conversationId: target,
      by: { source: 'agent' },
    } as unknown as ActionContext)
  const records = async () => (await opened.harness.snapshot(Automations, context))!.automations
  const record = async (id: string) => (await records())[id]
  const emit = (name: string, data: JsonValue = {}) =>
    opened.harness.commit((tx) => host.emit(tx, defineEvent(name), data), context)
  const settle = () => until(async () => (await events.settled()) && (await owner.settled()))
  const usage = (percent: number, id: ConversationId = target) =>
    opened.harness.commit(async (tx) => {
      Object.assign(await tx.doc(ContextUsageDoc, id), {
        percent,
        tokens: percent * 10000,
        window: 1000000,
        at: Date.now(),
      })
    }, context)
  const standing = (name: string, id: ConversationId) =>
    opened.harness.commit(async (tx) => {
      ;(await tx.doc(Standing, ROOT_CONVERSATION_ID))[name] = id
    }, context)
  return {
    root,
    host,
    standing,
    action,
    records,
    record,
    target,
    emit,
    settle,
    startEvents: events.start,
    stopEvents: events.stop,
    usage,
    send,
    get harness() {
      return opened.harness
    },
    opener: lifecycle.open,
    closer: lifecycle.close,
    reopen: async () => {
      await events.stop()
      await lifecycle.close()
      await opened.close()
      opened = await prepared.open()
      await lifecycle.open()
      await events.start()
    },
    fail: () => {
      fail = true
    },
    rolledBack: () => rolledBack,
    unloadOwner: async () => {
      await owner.stop()
      await ownerLifecycle.close()
    },
    reloadOwner: async () => {
      await ownerLifecycle.open()
      await owner.start()
    },
  }
}

it('matches only new events and strict filters', async () => {
  const f = await fixture()
  await f.stopEvents()
  await f.emit('workspaces.check', { result: 'failed' })
  const a = (await f.action('create', {
    name: 'Check',
    event: { name: 'workspaces.check', where: { result: 'failed' } },
  })) as Automation
  await f.startEvents()
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(0)
  await f.emit('workspaces.check', { result: 'passed' })
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(0)
  await f.emit('workspaces.check', { result: 'failed' })
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(1)
  await f.action('pause', { id: a.id })
  await f.stopEvents()
  await f.emit('workspaces.check', { result: 'failed' })
  await f.action('resume', { id: a.id })
  await f.startEvents()
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(1)
  await f.action('run', { id: a.id })
  expect((await f.record(a.id)).fires).toBe(2)
})

it('wakes its subscriber once when a conversation next answers, not for an earlier answer', async () => {
  const f = await fixture()
  const target = (await f.harness.conversation(f.target, context))!
  const { model } = await (await f.harness.conversation(ROOT_CONVERSATION_ID, context))!.agent(
    context,
  )
  await f.harness.commit((tx) => configure(tx, f.target, { model }), context)
  const ask = async (text: string) =>
    (await target.submit({ type: 'input', content: text }, context)).wait(context)
  await ask('Earlier')
  await f.settle()
  await expect(
    f.action('create', {
      name: 'Loops',
      event: { name: 'conversations.answered', where: { conversation: `#${f.target}` } },
    }),
  ).rejects.toThrow('once: true')
  const a = (await f.action('create', {
    name: `#${f.target} finished`,
    event: {
      name: 'conversations.answered',
      where: { conversation: `#${f.target}` },
      once: true,
    },
    subscribers: [ROOT_CONVERSATION_ID],
  })) as Automation
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(0)
  // Review of aac991c2: an answer settled before creation but announced after it must not use up the one wake.
  const earlier = (await target.context(context)).entries.findLast(
    (e) => e.kind === 'pi.assistant',
  )!
  await f.emit('conversations.answered', { conversation: f.target, entry: earlier.id })
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(0)
  await ask('Next')
  await f.settle()
  await until(async () =>
    (await f.harness.conversation(ROOT_CONVERSATION_ID, context))!
      .context(context)
      .then((view) => view.entries.some((e) => e.kind === 'automations.fired')),
  )
  await ask('Later')
  await f.settle()
  expect(await f.record(a.id)).toMatchObject({ fires: 1, enabled: false })
})

it("matches @ultimate's compaction by its conversation when the event comes, after its conversation changes", async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Note after compaction',
    event: { name: 'conversations.compacted', where: { conversation: '@ultimate' } },
  })) as Automation
  // No @ultimate yet: nothing matches, not even an event without a conversation.
  await f.emit('conversations.compacted', { conversation: f.target, entry: 1 })
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(0)
  const standing = (id: number) =>
    f.harness.commit(async (tx) => {
      ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = id as never
    }, context)
  await standing(f.target)
  // Another conversation (a root's tally compacted from its footer) is not @ultimate.
  await f.emit('conversations.compacted', { conversation: 1, entry: 2 })
  await f.emit('conversations.compacted', { conversation: f.target, entry: 3 })
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(1)
  // @ultimate in a new conversation: the old one no longer fires, the new one does.
  await standing(f.target + 100)
  await f.emit('conversations.compacted', { conversation: f.target, entry: 4 })
  await f.emit('conversations.compacted', { conversation: f.target + 100, entry: 5 })
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(2)
})

it('wakes an @name subscriber in the conversation the agent has when it fires, after its conversation changes', async () => {
  const f = await fixture()
  const wake = async (id: ConversationId) =>
    (await (await f.harness.conversation(id, context))!.context(context)).entries.filter(
      (e) => e.kind === 'automations.fired',
    ).length
  const next = await f.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.target
    return child.id
  }, context)
  const a = (await f.action('create', {
    name: 'Remind',
    schedule: 'every 1d',
    subscribers: ['@ultimate'],
  })) as Automation
  expect(a.subscribers).toEqual(['@ultimate'])
  await f.action('run', { id: a.id })
  await until(async () => (await wake(f.target)) === 1)
  // @ultimate in a new conversation: the next fire goes there.
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = next
  }, context)
  await f.action('run', { id: a.id })
  await until(async () => (await wake(next)) === 1)
  expect(await wake(f.target)).toBe(1)
})

it("lists an owner's trigger only while it is loaded and keeps its reactor's cursor across a reload", async () => {
  const f = await fixture()
  const names = async () =>
    ((await f.action('events')) as { name: string }[]).map(({ name }) => name)
  const a = (await f.action('create', {
    name: 'Update',
    event: { name: 'update.applied' },
  })) as Automation
  await f.emit('update.applied')
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(1)
  await f.unloadOwner()
  expect(await names()).not.toContain('update.applied')
  await expect(
    f.action('create', { name: 'Gone', event: { name: 'update.applied' } }),
  ).rejects.toThrow('Unknown event: update.applied')
  // Emitted while the owner is unloaded: its reactor handles it once it is back, the earlier one never again.
  await f.emit('update.applied')
  await f.reloadOwner()
  expect(await names()).toContain('update.applied')
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(2)
})

it('fires multiple automations for one event in the same transaction', async () => {
  const f = await fixture()
  const first = (await f.action('create', {
    name: 'First',
    event: { name: 'update.applied' },
  })) as Automation
  const second = (await f.action('create', {
    name: 'Second',
    event: { name: 'update.applied' },
  })) as Automation
  await f.emit('update.applied')
  await f.settle()
  expect((await f.record(first.id)).fires).toBe(1)
  expect((await f.record(second.id)).fires).toBe(1)
})

it('uses strict top-level filter equality and bounded one-line event summaries', async () => {
  const f = await fixture()
  const compacted = (await f.action('create', {
    name: 'Compacted',
    event: { name: 'conversations.compacted', where: { conversation: f.target } },
  })) as Automation
  await f.emit('conversations.compacted', { conversation: String(f.target) })
  await f.settle()
  expect((await f.record(compacted.id)).fires).toBe(0)
  await f.emit('conversations.compacted', { conversation: f.target, reason: 'Many\n'.repeat(100) })
  await f.settle()
  expect((await f.record(compacted.id)).fires).toBe(1)
  const fired = await f.host.eventLog.recent({ events: [defineEvent('automations.fired')] })
  const text = (fired[0].data as { text: string }).text
  expect(text.length).toBeLessThanOrEqual(200)
  expect(text).not.toContain('\n')
  await f.action('create', { name: 'Landed', event: { name: 'workspaces.landed' } })
  await f.emit('workspaces.landed', { sha: 'abc1234567', title: 'Title' })
  await f.settle()
  expect(
    (await f.host.eventLog.recent({ events: [defineEvent('automations.fired')] }))[0].data,
  ).toMatchObject({ text: 'workspaces.landed abc1234 "Title"' })
})

it('rolls back a fire and its cursor together, then retries exactly once', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Branched',
    event: { name: 'lineage.branched' },
  })) as Automation
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  f.fail()
  await f.emit('lineage.branched')
  await until(f.rolledBack)
  await until(async () => (await f.host.eventLog.reactors()).some((r) => !!r.failure))
  expect((await f.record(a.id)).fires).toBe(0)
  await vi.advanceTimersByTimeAsync(1_000)
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(1)
  await f.stopEvents()
  await f.startEvents()
  await f.settle()
  expect((await f.record(a.id)).fires).toBe(1)
})

it('uses context hysteresis and catches a missed crossing on open once', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const f = await fixture()
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.target
  }, context)
  const a = (await f.action('create', {
    name: 'Context',
    condition: { metric: 'context', of: '@ultimate', above: 80 },
  })) as Automation
  for (const [percent, fires, armed] of [
    [79, 0, true],
    [81, 1, false],
    [85, 1, false],
    [75, 1, false],
    [69, 1, true],
    [81, 2, false],
  ] as const) {
    await f.usage(percent)
    await until(async () => (await f.record(a.id)).condition?.value === percent)
    expect((await f.record(a.id)).fires).toBe(fires)
    expect((await f.record(a.id)).condition?.armed).toBe(armed)
  }
  await f.usage(69)
  await until(async () => (await f.record(a.id)).condition?.armed === true)
  await f.closer()
  await f.usage(81)
  expect((await f.record(a.id)).fires).toBe(2)
  await f.opener()
  expect((await f.record(a.id)).fires).toBe(3)
  await f.opener()
  expect((await f.record(a.id)).fires).toBe(3)
})

it('sees a re-arm and the crossing after it even when both commit before evaluation', async () => {
  const f = await fixture()
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.target
  }, context)
  const a = (await f.action('create', {
    name: 'Lagging',
    condition: { metric: 'context', of: '@ultimate', above: 80 },
  })) as Automation
  await f.usage(81)
  await until(async () => (await f.record(a.id)).fires === 1)
  // Both measurements are in before the watcher's queue reaches either.
  await Promise.all([f.usage(69), f.usage(81)])
  await until(async () => (await f.record(a.id)).fires === 2)
  expect((await f.record(a.id)).condition?.armed).toBe(false)
})

it('evaluates on create and resume, including a numeric conversation target', async () => {
  const f = await fixture()
  await f.usage(81)
  const a = (await f.action('create', {
    name: 'Full',
    condition: { metric: 'context', of: `#${f.target}`, above: 80 },
  })) as Automation
  expect((await f.record(a.id)).fires).toBe(1)
  await f.action('pause', { id: a.id })
  await f.harness.commit(async (tx) => {
    ;(await tx.doc(Automations)).automations[a.id].condition!.armed = true
  }, context)
  await f.action('resume', { id: a.id })
  expect((await f.record(a.id)).fires).toBe(2)
})

it('lists the core and registered event definitions and validates trigger inputs and changes', async () => {
  const f = await fixture()
  const events = (await f.action('events')) as {
    name: string
    description: string
    fields: object
  }[]
  expect(events.map((event) => event.name)).toContain(Changed.name)
  const invalid: JsonValue[] = [
    { event: { name: 'unknown' } },
    { event: { name: 'health.changed', where: { unknown: 'x' } } },
    { condition: { metric: 'context', of: '@ultimate', above: 100 } },
    { condition: { metric: 'context', of: '#99999', above: 80 } },
    { condition: { metric: 'context', of: '@missing', above: 80 } },
    { event: { name: 'update.applied' }, schedule: 'every 1h' },
  ]
  for (const args of invalid)
    await expect(f.action('create', { name: 'Bad', ...(args as object) })).rejects.toThrow(/.+/)
  const a = (await f.action('create', {
    name: 'Event',
    event: { name: 'health.changed' },
  })) as Automation
  await f.action('update', {
    id: a.id,
    event: { name: 'health.changed', where: { provider: 'openai' } },
  })
  expect((await f.record(a.id)).event?.where).toEqual({ provider: 'openai' })
  // An event may become a condition, one trigger at a time.
  await expect(
    f.action('update', {
      id: a.id,
      event: { name: 'health.changed' },
      condition: { metric: 'context', of: '@ultimate', above: 80 },
    }),
  ).rejects.toThrow('at most one')
  await f.action('update', {
    id: a.id,
    condition: { metric: 'context', of: '@ultimate', above: 80 },
  })
  const changed = await f.record(a.id)
  expect(changed.event).toBeUndefined()
  expect(changed.condition).toMatchObject({ of: '@ultimate', above: 80, armed: true })
})

it('nudges with a prompt above the composer, no model message, once per crossing, cleared when context drops', async () => {
  const f = await fixture({ nudge: true })
  await f.standing('ultimate', f.target)
  await f.harness.commit(
    (tx) =>
      configure(tx, f.target, {
        model: { provider: 'faux', modelId: 'large' },
        compaction: { backgroundTokens: 100_000 },
      }),
    context,
  )
  const prompts = async () => (await f.harness.snapshot(Prompts, f.target, context))?.prompts ?? []
  const fired = async () =>
    (await (await f.harness.conversation(f.target, context))!.context(context)).entries.filter(
      (e) => e.kind === 'automations.fired',
    )
  for (const percent of [30, 41, 55]) await f.usage(percent)
  await until(async () => (await prompts()).length === 1)
  expect((await prompts())[0]).toMatchObject({
    id: 'compaction-nudge',
    title: 'Context at 41% · 410K of 1M',
    body: expect.stringContaining('at about 884K'),
    actions: [{ label: 'Self-improve, then compact' }, { label: 'Compact now' }],
  })
  expect(await fired()).toEqual([])
  await f.usage(12)
  await until(async () => (await prompts()).length === 0)
  await f.usage(45)
  await until(async () => (await prompts()).length === 1)
  expect((await f.record('compaction-nudge')).fires).toBe(2)
})

it('shows a prompt automation in each subscriber instead of waking it, one per automation', async () => {
  const f = await fixture()
  const prompt = {
    title: 'Landed',
    body: 'Try it now?',
    actions: [{ label: 'Test it now', text: 'Test the landing.' }],
  }
  const a = (await f.action('create', {
    name: 'Try landing',
    schedule: 'every 1d',
    prompt,
  })) as Automation
  await f.action('run', { id: a.id })
  await f.action('run', { id: a.id })
  const shown = async () => (await f.harness.snapshot(Prompts, f.target, context))?.prompts ?? []
  await until(async () => (await f.record(a.id)).history?.[0].to.length === 1)
  await until(async () => (await shown()).length === 1)
  expect((await shown())[0]).toMatchObject({ id: a.id, name: 'Try landing', ...prompt })
  const view = await (await f.harness.conversation(f.target, context))!.context(context)
  expect(view.entries.filter((e) => e.kind === 'automations.fired')).toEqual([])
  await actions.dismiss({ id: a.id }, {
    host: f.host,
    conversationId: f.target,
    by: { source: 'person' },
  } as unknown as ActionContext)
  expect(await shown()).toEqual([])
})

it('nudges only the standing @ultimate, not a coordinator or another standing agent that can compact', async () => {
  const f = await fixture({ nudge: true })
  const agent = () =>
    f.harness.commit(async (tx) => {
      const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, child.id, {})
      ;(await tx.doc(AgentDoc, child.id)).tools = ['compact']
      return child.id
    }, context)
  const coordinator = await agent()
  const triage = await agent()
  await f.standing('ultimate', f.target)
  await f.standing('triage', triage)
  const nudges = async (id: ConversationId) =>
    (await f.harness.snapshot(Prompts, id, context))?.prompts ?? []
  await f.usage(45, coordinator)
  await f.usage(45, triage)
  await f.usage(45)
  await until(async () => (await nudges(f.target)).length === 1)
  expect(await nudges(coordinator)).toEqual([])
  expect(await nudges(triage)).toEqual([])
  const record = await f.record('compaction-nudge')
  expect(record.fires).toBe(1)
  expect(record.condition?.nudged).toEqual([f.target])
})

it('re-arms context conditions below scaled hysteresis, on compaction, and when update changes threshold', async () => {
  const f = await fixture()
  await f.standing('ultimate', f.target)
  const other = await f.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    return child.id
  }, context)
  const a = (await f.action('create', {
    name: 'Low threshold',
    condition: { metric: 'context', of: `@ultimate`, above: 10 },
  })) as Automation
  await f.usage(11)
  await until(async () => (await f.record(a.id)).fires === 1)
  expect((await f.record(a.id)).condition?.armed).toBe(false)

  // Scaled hysteresis lets above: 10 re-arm below 5% instead of an unreachable < 0%.
  await f.usage(4)
  await until(async () => (await f.record(a.id)).condition?.armed === true)
  await f.usage(11)
  await until(async () => (await f.record(a.id)).fires === 2)
  expect((await f.record(a.id)).condition?.armed).toBe(false)

  // Unrelated compaction does not re-arm; watched compaction does.
  await f.emit('conversations.compacted', { conversation: other, entry: 1 })
  await f.settle()
  expect((await f.record(a.id)).condition?.armed).toBe(false)
  await f.emit('conversations.compacted', { conversation: f.target, entry: 2 })
  await f.settle()
  expect((await f.record(a.id)).condition?.armed).toBe(true)

  // Updating with the same target and threshold keeps armed: false.
  await f.usage(15)
  await until(async () => (await f.record(a.id)).fires === 3)
  expect((await f.record(a.id)).condition?.armed).toBe(false)
  await f.action('update', {
    id: a.id,
    condition: { metric: 'context', of: '@ultimate', above: 10 },
  })
  expect((await f.record(a.id)).condition?.armed).toBe(false)
  expect((await f.record(a.id)).fires).toBe(3)

  // Changing above re-arms and evaluates against current usage.
  await f.usage(40)
  await until(async () => (await f.record(a.id)).condition?.value === 40)
  await f.action('update', {
    id: a.id,
    condition: { metric: 'context', of: '@ultimate', above: 22 },
  })
  expect((await f.record(a.id)).fires).toBe(4)
  expect((await f.record(a.id)).condition?.armed).toBe(false)
})
