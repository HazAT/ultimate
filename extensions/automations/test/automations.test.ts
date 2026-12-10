import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import type { JsonValue } from '@earendil-works/chord/json'
import { awaitWithContext } from '@earendil-works/chord/context'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { afterEach, expect, it, vi } from 'vitest'
import { obj } from '@earendil-works/pi-schema'
import { defineDoc, defineExtension, defineTool, configure } from '@earendil-works/pi-durable'
import { AgentDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import type { ConversationId, EntryId, JsonObject, TaskId, Tx } from '@earendil-works/pi-durable'
import { context, prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { Profile } from '../../subagents/api.ts'
import { Workspaces } from '../../workspaces/workspaces.ts'
import automations, { actions, Automations } from '../server.ts'
import type { Automation } from '../server.ts'
import type { AutomationsService } from '../api.ts'
import type { ActionContext } from '../../../server/actions.ts'
import type { SubagentsService } from '../../subagents/api.ts'
import { createChild } from '../../subagents/children.ts'
import { concludeIn } from '../../conversations/server.ts'
import { concludedIn, concludedOnceIn } from '../../conversations/projection.ts'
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
  await mkdir(join(root, 'agents'))
  await writeFile(
    join(root, 'agents/writer.md'),
    '---\nname: writer\ndescription: Writes\ntools: [hold]\nisolate: worktree\n---\nOnly write the report.\n',
  )
  await writeFile(
    join(root, 'agents/watcher.md'),
    '---\nname: watcher\ndescription: Watches\ntools: []\n---\nShort.\n',
  )
  await writeFile(
    join(root, 'agents/delegator.md'),
    '---\nname: delegator\ndescription: Delegates\ntools: [hold, subagent]\n---\nDelegate.\n',
  )
  await writeFile(
    join(root, 'agents/inheritor.md'),
    '---\nname: inheritor\ndescription: Inherits\n---\nInherit.\n',
  )
  const prepared = await prepareHarness({
    ultimateRoot: root,
    userHome,
    home: join(root, 'home'),
    faux: fauxProvider(),
  })
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  let opened: OpenHost
  let enabled = true
  let release: (() => void) | undefined
  let providerDown = false
  prepared.registry.install(
    defineExtension({
      name: 'subagents',
      tools: [
        defineTool({
          name: 'hold',
          description: 'Wait',
          parameters: obj({}),
          replay: 'safe',
          execute: async (_args, _api, ctx) => {
            await awaitWithContext(
              new Promise<void>((resolve) => {
                release = resolve
              }),
              ctx,
            )
            return { output: [{ type: 'text', text: 'Released' }] }
          },
        }),
        defineTool({
          name: 'subagent',
          description: 'Delegate',
          parameters: obj({}),
          replay: 'safe',
          execute: async () => ({ output: [{ type: 'text', text: 'Delegated' }] }),
        }),
      ],
    }),
  )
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
    notice: (message: string) => {
      throw new Error(message)
    },
    onClose: () => {},
    projectSetup: async () => ({ decision: false }),
    harness: () => opened.harness,
    metadata: Metadata,
    extensions: () => [{ name: 'subagents', enabled }],
    ...apis(provided),
  }
  provided.set('subagents', {
    createChild: (tx, options) => createChild(host, tx, options),
  } satisfies Partial<SubagentsService>)
  provided.set('messages', {
    answerText: async (tx: Tx, _id: ConversationId, entry: EntryId) => {
      const answer = (await tx.entry(entry))?.model?.[0]
      return answer?.role === 'assistant'
        ? answer.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
        : ''
    },
  })
  provided.set('workspaces', { doc: Workspaces })
  provided.set('conversations', {
    concludedIn,
    concludedOnceIn,
    concludeIn: (tx: Tx, ids: ConversationId[], by: ConversationId) =>
      concludeIn(host, tx, ids, by),
  })
  const extension = automations(host as unknown as Parameters<typeof automations>[0])
  prepared.registry.install(extension)
  const route: FauxResponseFactory = (transcript) => {
    prepared.faux!.appendResponses([route])
    const last = transcript.messages.findLast((m) => m.role !== 'system')!
    const text =
      typeof last.content === 'string'
        ? last.content
        : last.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
    if (last.role === 'user' && (text === 'FAIL' || providerDown))
      return fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'Provider exploded' })
    if (last.role === 'user' && text === 'HOLD')
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    if (last.role === 'user' && text.startsWith('AUTOMATION '))
      return fauxAssistantMessage([fauxToolCall('automation', JSON.parse(text.slice(11)))], {
        stopReason: 'toolUse',
      })
    return fauxAssistantMessage([fauxText(`Answer: ${text}\nSecond line`)])
  }
  prepared.faux!.setResponses([route])
  opened = await prepared.open()
  hosts.push(opened)
  const action = async (
    name: keyof typeof actions,
    args: JsonValue = {},
    conversationId?: number,
  ): Promise<unknown> => actions[name](args, { host, conversationId } as unknown as ActionContext)
  const records = async () =>
    Object.values((await opened.harness.snapshot(Automations, context))?.automations ?? {})
  return {
    prepared,
    provided,
    extension,
    disableDependency: () => {
      enabled = false
    },
    removeProfile: () => rm(join(root, 'agents/writer.md')),
    get opened() {
      return opened
    },
    open: () => lifecycle.open(),
    action,
    records,
    held: () => !!release,
    providerDown: (down: boolean) => {
      providerDown = down
    },
    recovered: (provider: string) =>
      opened.harness.commit(
        (tx) => (provided.get('automations') as AutomationsService).recovered(tx, provider),
        context,
      ),
    release: () => release!(),
    async reopen() {
      if (hosts.includes(opened)) {
        await opened.close()
        hosts.splice(hosts.indexOf(opened), 1)
      }
      opened = await prepared.open()
      hosts.push(opened)
    },
    async close() {
      await opened.close()
      hosts.splice(hosts.indexOf(opened), 1)
    },
  }
}

it('fires every 2s into distinct answered conversations and supports pause, resume, run and delete', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Report',
    prompt: 'Scheduled report',
    schedule: 'every 2s',
  })) as Automation
  await until(
    async () => (await f.records())[0].runs.filter((r) => r.status === 'done').length >= 2,
    7000,
  )
  await f.action('pause', { id: a.id })
  await until(async () => (await f.records())[0].runs.every((r) => r.status !== 'running'))
  const runs = (await f.records())[0].runs
  const started = runs.filter((r) => r.status !== 'skipped')
  expect(new Set(started.map((r) => r.conversationId)).size).toBe(started.length)
  for (const run of started) {
    expect(run.answer).toBe('Answer: Scheduled report')
    const child = (await f.opened.harness.conversation(run.conversationId!, context))!
    const view = await child.context(context)
    expect(
      view.entries.some(
        (e) => e.model?.[0]?.role === 'user' && e.model[0].content === 'Scheduled report',
      ),
    ).toBe(true)
    expect((await child.agent(context)).tools.map((t) => t.name)).not.toContain('automation')
    expect((await f.opened.harness.snapshot(Metadata, child.id, context))?.label).toBe('automation')
  }
  await vi.advanceTimersByTimeAsync(2200)
  expect((await f.records())[0].runs).toHaveLength(runs.length)
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs.at(-1)?.status === 'done')
  expect((await f.records())[0].runs).toHaveLength(runs.length + 1)
  await f.action('resume', { id: a.id })
  await until(
    async () => (await f.records())[0].runs.slice(runs.length + 1).some((r) => r.status === 'done'),
    3500,
  )
  await f.action('delete', { id: a.id })
  expect(await f.records()).toEqual([])
  expect(await f.opened.harness.conversation(runs[0].conversationId!, context)).toBeDefined()
})

it('fires a subscriber-only schedule without creating a run conversation', async () => {
  const f = await fixture()
  const target = await f.opened.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    return child
  }, context)
  const a = (await f.action('create', {
    name: 'Wake',
    schedule: 'every 2s',
    subscribers: [target.id],
  })) as Automation
  const fired = async () => {
    const conversation = (await f.opened.harness.conversation(target.id, context))!
    return (await conversation.context(context)).entries.filter(
      (e) => e.conversationId === target.id && e.kind === 'automations.fired',
    )
  }
  await until(async () => (await fired()).length > 0)
  await f.action('pause', { id: a.id })
  expect((await fired())[0].data).toEqual({ id: a.id, name: 'Wake', text: '' })
  expect((await f.records())[0].runs).toEqual([])
  expect((await f.records())[0].fires).toBeGreaterThan(0)
  const conversations = await f.opened.harness.commit(
    (tx) => tx.scanConversations({}, 100),
    context,
  )
  for (const child of conversations.items) {
    expect((await f.opened.harness.snapshot(Metadata, child.id, context))?.label).not.toBe(
      'automation',
    )
  }
})

it('wakes a promptless schedule fire without a dangling colon, naming the schedule', async () => {
  // The wake used to read `Automation A1 "Watch" fired: ` with an empty body.
  const f = await fixture()
  const target = await f.opened.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    return child
  }, context)
  const a = (await f.action('create', {
    name: 'Watch',
    schedule: 'every 30m',
    subscribers: [target.id],
  })) as Automation
  await f.action('run', { id: a.id })
  const fired = async () => {
    const conversation = (await f.opened.harness.conversation(target.id, context))!
    return (await conversation.context(context)).entries.filter(
      (e) => e.conversationId === target.id && e.kind === 'automations.fired',
    )
  }
  await until(async () => (await fired()).length === 1)
  expect((await fired())[0].model?.[0]?.content).toBe(
    `Automation ${a.id} "Watch" fired (Every 30 minutes)`,
  )
})

it('tells a woken branch that an empty answer sends nothing to its starter', async () => {
  // A monitor branch sent "No change." to its starter every 30 minutes for hours: nothing told it that ending with no text stays quiet.
  const f = await fixture()
  const target = await f.opened.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    return child
  }, context)
  f.provided.set('workspaces.branches', {
    starter: async (id: ConversationId) => (id === target.id ? 34 : undefined),
    working: async () => false,
  })
  const a = (await f.action('create', {
    name: 'Watch',
    schedule: 'every 30m',
    subscribers: [target.id],
  })) as Automation
  await f.action('run', { id: a.id })
  const fired = async () => {
    const conversation = (await f.opened.harness.conversation(target.id, context))!
    return (await conversation.context(context)).entries.filter(
      (e) => e.conversationId === target.id && e.kind === 'automations.fired',
    )
  }
  await until(async () => (await fired()).length === 1)
  expect((await fired())[0].model?.[0]?.content).toBe(
    `Automation ${a.id} "Watch" fired (Every 30 minutes)\nYour final answer reaches #34. When nothing needs its attention, end your turn with no text: an empty answer sends nothing.`,
  )
  const briefing = (await f.action('create', {
    name: 'Briefing',
    prompt: 'Brief me',
    schedule: 'every 1d',
    subscribers: [target.id],
  })) as Automation
  await f.action('run', { id: briefing.id })
  const finished = async () => {
    const conversation = (await f.opened.harness.conversation(target.id, context))!
    return (await conversation.context(context)).entries.filter(
      (e) => e.conversationId === target.id && e.kind === 'automations.finished',
    )
  }
  await until(async () => (await finished()).length === 1)
  expect((await finished())[0].model?.[0]?.content).toMatch(
    /^Automation A2 "Briefing" finished[^]*Answer: Brief me[^]*\nYour final answer reaches #34\. When nothing needs its attention, end your turn with no text: an empty answer sends nothing\.$/,
  )
})

it("delivers a prompt run's answer to its subscribers when the run ends", async () => {
  // A daily briefing's subscriber got only the empty fire notice; the answer stayed in the run conversation.
  const f = await fixture()
  const target = await f.opened.harness.commit(async (tx) => {
    const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
    await configure(tx, child.id, {})
    return child
  }, context)
  const a = (await f.action('create', {
    name: 'Briefing',
    prompt: 'Brief me',
    schedule: 'every 1d',
    subscribers: [target.id],
  })) as Automation
  await f.action('run', { id: a.id })
  const delivered = async () => {
    const conversation = (await f.opened.harness.conversation(target.id, context))!
    return (await conversation.context(context)).entries.filter(
      (e) => e.conversationId === target.id && e.kind.startsWith('automations.'),
    )
  }
  await until(async () => (await delivered()).length > 0)
  expect((await delivered()).map((e) => [e.kind, e.data])).toEqual([
    ['automations.finished', { id: a.id, name: 'Briefing', text: 'Answer: Brief me\nSecond line' }],
  ])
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
  const fired = async (id: ConversationId) => {
    const conversation = (await f.opened.harness.conversation(id, context))!
    return (await conversation.context(context)).entries.filter(
      (e) => e.conversationId === id && e.kind === 'automations.fired',
    )
  }
  await until(async () => (await fired(other)).length > 0)
  await f.action('pause', { id: a.id })
  expect(await fired(lander)).toEqual([])
})

it('pause keeps a running profile run alive, skips overlap, and abort cancels a run', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Hold',
    prompt: 'HOLD',
    schedule: 'every 1s',
    agent: 'writer',
  })) as Automation
  await until(f.held)
  const run = (await f.records())[0].runs[0]
  const child = (await f.opened.harness.conversation(run.conversationId!, context))!
  const agent = await child.agent(context)
  expect(agent.tools.map((t) => t.name)).toEqual(['hold'])
  expect(agent.instructions).toBe('Only write the report.')
  // Labelled 'automation', the run still records the definition it runs, which fast mode reads.
  expect(await f.opened.harness.snapshot(Profile, child.id, context)).toEqual({
    definition: 'writer',
  })
  await until(async () => (await f.records())[0].runs.some((r) => r.status === 'skipped'), 2500)
  await f.action('pause', { id: a.id })
  expect((await f.records())[0].runs[0].status).toBe('running')
  f.release()
  await until(async () => (await f.records())[0].runs[0].status === 'done')
  await f.opened.harness.waitForTask(Number(run.id) as TaskId, context)
  const manual = (await f.action('run', { id: a.id })) as { id: string }
  expect(manual.id).not.toMatch(/^skipped:/)
  await until(async () => !!(await f.records())[0].runs.at(-1)?.conversationId)
  await f.action('abort', { id: a.id, runId: manual.id })
  await until(async () => (await f.records())[0].runs.at(-1)?.status === 'aborted')
  await expect(f.action('update', { id: a.id, agent: 'missing' })).rejects.toThrow('Unknown agent')
})

it('keeps a run that is still going when 50 later fires skip, so its answer is recorded', async () => {
  const f = await fixture()
  await f.action('create', { name: 'Long', prompt: 'HOLD', schedule: 'every 10m', agent: 'writer' })
  await vi.advanceTimersByTimeAsync(600_000)
  await until(f.held)
  const run = (await f.records())[0].runs[0]
  for (let fires = 2; fires <= 51; fires++) {
    await vi.advanceTimersByTimeAsync(600_000)
    await until(async () => (await f.records())[0].fires === fires)
  }
  const runs = (await f.records())[0].runs
  expect(runs).toHaveLength(50)
  expect(runs[0]).toMatchObject({ id: run.id, status: 'running' })
  f.release()
  await until(async () => (await f.records())[0].runs[0].status === 'done')
  expect((await f.records())[0].runs[0].answer).toBe('Answer: Released')
})

it('keeps subagent for a definition that lists it, as subagent start does', async () => {
  // A reviewer whose definition lists subagent to hand deep dives to a helper lost it when an automation ran it.
  const f = await fixture()
  const tools = async (agent: string) => {
    const a = (await f.action('create', {
      name: agent,
      prompt: 'Report',
      schedule: { kind: 'at', time: new Date(Date.now() + 3_600_000).toISOString() },
      agent,
    })) as Automation
    await f.action('run', { id: a.id })
    await until(async () => {
      const record = (await f.records()).find((r) => r.id === a.id)!
      return record.runs[0]?.status === 'done'
    })
    const run = (await f.records()).find((r) => r.id === a.id)!.runs[0]
    const child = (await f.opened.harness.conversation(run.conversationId!, context))!
    return (await child.agent(context)).tools.map((t) => t.name)
  }
  expect(await tools('delegator')).toEqual(['hold', 'subagent'])
  expect(await tools('inheritor')).not.toContain('subagent')
})

it('fires nothing while the host is paused and catches up once after Play', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Report',
    prompt: 'Scheduled report',
    schedule: 'every 2s',
  })) as Automation
  await until(async () => !!(await f.records())[0].nextAt)
  // The host's pause holds Pi's scheduler; an automation fire is a scheduler task, so it starts nothing.
  f.opened.harness.hold()
  await vi.advanceTimersByTimeAsync(5000)
  expect((await f.records())[0].runs).toEqual([])
  f.opened.harness.release()
  await waitFor(async () => (await f.records())[0].runs.some((r) => r.status === 'done'))
  await f.action('pause', { id: a.id })
  // One missed fire, not one per period the pause lasted.
  expect((await f.records())[0].runs.filter((r) => r.status !== 'skipped')).toHaveLength(1)
})

it('catches up a missed fire exactly once after reopening', async () => {
  const f = await fixture()
  await f.action('create', {
    name: 'Once',
    prompt: 'After restart',
    schedule: { kind: 'at', time: new Date(Date.now() + 1200).toISOString() },
  })
  await until(async () => !!(await f.records())[0].nextAt)
  await f.close()
  await vi.advanceTimersByTimeAsync(1500)
  await f.reopen()
  await until(async () => (await f.records())[0].runs[0]?.status === 'done')
  await f.reopen()
  await vi.advanceTimersByTimeAsync(300)
  const a = (await f.records())[0]
  expect(a.runs).toHaveLength(1)
  expect(a.enabled).toBe(false)
})

it('fails removed profiles clearly and requires the subagents extension', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Profile',
    prompt: 'Hello',
    schedule: 'every 15m',
    agent: 'writer',
  })) as Automation
  await f.removeProfile()
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs[0]?.status === 'failed')
  expect((await f.records())[0].runs[0].answer).toContain('Unknown agent: writer')
  await f.action('pause', { id: a.id })
  f.disableDependency()
  await expect(f.action('list')).rejects.toThrow(
    'automations needs the subagents extension enabled',
  )
})

it('marks a failed run done when a later run in its conversation answers', async () => {
  const f = await fixture()
  await f.open()
  const a = (await f.action('create', {
    name: 'Flaky',
    prompt: 'FAIL',
    schedule: 'every 15m',
    subscribers: [ROOT_CONVERSATION_ID],
  })) as Automation
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs[0]?.status === 'failed')
  await vi.advanceTimersByTimeAsync(2000)
  const failed = (await f.records())[0].runs[0]
  expect(failed).toMatchObject({
    status: 'failed',
    answer: 'ended without an answer (model_error)',
  })
  expect(failed.firstTurnFailure).toBeUndefined()

  const child = (await f.opened.harness.conversation(failed.conversationId!, context))!
  await (
    await child.submit(
      { type: 'input', content: 'Continue', requestId: 'watchdog-retry:1' },
      context,
    )
  ).wait(context)
  await until(async () => (await f.records())[0].runs[0].status === 'done')
  const recovered = (await f.records())[0].runs[0]
  expect(recovered).toMatchObject({
    id: failed.id,
    answer: 'Answer: Continue',
    firstTurnFailure: 'ended without an answer (model_error)',
  })
  expect(recovered.finishedAt).toBeGreaterThan(failed.finishedAt!)
  const root = (await f.opened.harness.conversation(ROOT_CONVERSATION_ID, context))!
  await until(async () =>
    (await root.context(context)).entries.some(
      (e) =>
        e.kind === 'automations.finished' &&
        (e.data as { text?: string }).text === 'Answer: Continue\nSecond line',
    ),
  )

  await (
    await child.submit({ type: 'input', content: 'Again', requestId: 'later' }, context)
  ).wait(context)
  await vi.advanceTimersByTimeAsync(500)
  expect((await f.records())[0].runs[0]).toMatchObject({ answer: 'Answer: Continue' })
})

// A daily check died in a provider outage longer than watchdog's retries and waited for someone to notice.
it('continues a run that died from a provider error once, when its provider works again', async () => {
  const f = await fixture()
  await f.open()
  const a = (await f.action('create', {
    name: 'Daily check',
    prompt: 'Check',
    schedule: 'every 15m',
    subscribers: [ROOT_CONVERSATION_ID],
  })) as Automation
  f.providerDown(true)
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs[0]?.status === 'failed')
  f.providerDown(false)
  await f.recovered('another-provider')
  await vi.advanceTimersByTimeAsync(500)
  expect((await f.records())[0].runs[0]).toMatchObject({ status: 'failed' })
  await f.recovered('faux')
  await until(async () => (await f.records())[0].runs[0].status === 'done')
  const run = (await f.records())[0].runs[0]
  expect(run).toMatchObject({ firstTurnFailure: 'ended without an answer (model_error)' })
  expect(run.answer).toContain('Answer: Automation')
  expect(run.resumedAt).toBeGreaterThan(0)
  await f.recovered('faux')
  await vi.advanceTimersByTimeAsync(500)
  const child = (await f.opened.harness.conversation(run.conversationId!, context))!
  const resumes = (await child.context(context)).entries.filter(
    (e) =>
      e.model?.[0]?.role === 'user' && JSON.stringify(e.model[0].content).includes('works again'),
  )
  expect(resumes).toHaveLength(1)
})

it('continues a subscriber whose wake died from a provider error, and leaves one that answered since', async () => {
  const f = await fixture()
  const [failing, answered] = await f.opened.harness.commit(async (tx) => {
    const made = []
    for (let i = 0; i < 2; i++) {
      const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
      await configure(tx, child.id, { model: { provider: 'faux', modelId: 'faux-1' } })
      made.push(child)
    }
    return made
  }, context)
  const a = (await f.action('create', {
    name: 'Wake',
    schedule: 'every 15m',
    subscribers: [failing.id, answered.id],
  })) as Automation
  f.providerDown(true)
  await f.action('run', { id: a.id })
  const assistants = async (id: ConversationId) =>
    (await (await f.opened.harness.conversation(id, context))!.context(context)).entries.filter(
      (e) => e.model?.[0]?.role === 'assistant',
    )
  await until(async () => (await assistants(failing.id)).length > 0)
  await until(async () => (await assistants(answered.id)).length > 0)
  await vi.advanceTimersByTimeAsync(500)
  f.providerDown(false)
  const other = (await f.opened.harness.conversation(answered.id, context))!
  await (await other.submit({ type: 'input', content: 'Hello' }, context)).wait(context)
  await f.recovered('faux')
  await until(async () =>
    JSON.stringify(await assistants(failing.id)).includes('Answer: Automation'),
  )
  await vi.advanceTimersByTimeAsync(500)
  expect(JSON.stringify(await assistants(answered.id))).not.toContain('Answer: Automation')
  await f.action('pause', { id: a.id })
})

it('leaves a failed run failed when its conversation answers only after a later run succeeded', async () => {
  const f = await fixture()
  await f.open()
  const a = (await f.action('create', {
    name: 'Slept through',
    prompt: 'FAIL',
    schedule: 'every 15m',
    subscribers: [ROOT_CONVERSATION_ID],
  })) as Automation
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs[0]?.status === 'failed')
  await vi.advanceTimersByTimeAsync(2000)
  await f.action('update', { id: a.id, prompt: 'Report' })
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs[1]?.status === 'done')
  const first = (await f.records())[0].runs[0]
  const child = (await f.opened.harness.conversation(first.conversationId!, context))!
  await (
    await child.submit(
      { type: 'input', content: 'Continue', requestId: 'watchdog-retry:1' },
      context,
    )
  ).wait(context)
  await vi.advanceTimersByTimeAsync(500)
  expect((await f.records())[0].runs[0]).toMatchObject({
    id: first.id,
    status: 'failed',
    answer: 'ended without an answer (model_error)',
  })
  const root = (await f.opened.harness.conversation(ROOT_CONVERSATION_ID, context))!
  expect(
    (await root.context(context)).entries.some(
      (e) =>
        e.kind === 'automations.finished' &&
        (e.data as { text?: string }).text?.startsWith('Answer: Continue'),
    ),
  ).toBe(false)
})

it('catches up on a failed run answered while the host was not watching', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Flaky',
    prompt: 'FAIL',
    schedule: 'every 15m',
    subscribers: [ROOT_CONVERSATION_ID],
  })) as Automation
  await f.action('run', { id: a.id })
  await until(async () => (await f.records())[0].runs[0]?.status === 'failed')
  const { conversationId } = (await f.records())[0].runs[0]
  const child = (await f.opened.harness.conversation(conversationId!, context))!
  for (const content of ['Continue', 'Follow-up'])
    await (
      await child.submit({ type: 'input', content, requestId: content }, context)
    ).wait(context)
  expect((await f.records())[0].runs[0].status).toBe('failed')
  await f.open()
  await until(async () => (await f.records())[0].runs[0].status === 'done')
  expect((await f.records())[0].runs[0].answer).toBe('Answer: Continue')
  const root = (await f.opened.harness.conversation(ROOT_CONVERSATION_ID, context))!
  await until(async () =>
    (await root.context(context)).entries.some(
      (e) =>
        e.kind === 'automations.finished' &&
        (e.data as { text?: string }).text === 'Answer: Continue\nSecond line',
    ),
  )
})

it('refuses resuming a spent one-shot through the action', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Spent',
    prompt: 'Hello',
    schedule: 'in 1s',
  })) as Automation
  await until(async () => (await f.records())[0].runs[0]?.status === 'done', 3000)
  await expect(f.action('resume', { id: a.id })).rejects.toThrow('update the time first')
  expect((await f.records())[0].runs).toHaveLength(1)
  expect((await f.records())[0].enabled).toBe(false)
})

it('uses subscriber-only fire history to skip the repeated cron hour', async () => {
  const f = await fixture()
  vi.setSystemTime(new Date('2026-10-25T00:29:59Z'))
  const a = (await f.action('create', {
    name: 'Wake',
    schedule: 'cron "30 2 * * *" Europe/Vienna',
    subscribers: [1],
  })) as Automation
  await until(async () => (await f.records())[0].fires === 1)
  await until(async () => (await f.records())[0].nextAt === Date.parse('2026-10-26T01:30:00Z'))
  expect((await f.records())[0].runs).toEqual([])
  await f.action('pause', { id: a.id })
})

it('validates one trigger, project script scope and action targets before creating records', async () => {
  const f = await fixture()
  await expect(f.action('create', { name: 'Missing', prompt: 'Hello' })).rejects.toThrow(
    'Exactly one',
  )
  await expect(
    f.action('create', { name: 'Both', schedule: 'every 1d', ask: 'Watch', prompt: 'Hello' }),
  ).rejects.toThrow('Exactly one')
  await expect(
    f.action('create', {
      name: 'Project',
      schedule: 'every 1d',
      prompt: 'Hello',
      scope: 'project',
    }),
  ).rejects.toThrow('only supported for script')
  await expect(f.action('create', { name: 'No action', schedule: 'every 1d' })).rejects.toThrow(
    'At least one',
  )
  await expect(
    f.action('create', { name: 'Bad target', schedule: 'every 1d', subscribers: [99999] }),
  ).rejects.toThrow('Unknown subscriber')
  expect(await f.records()).toEqual([])
  const caller = await f.opened.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const a = (await f.action(
    'create',
    { name: 'Default', schedule: 'every 1d' },
    caller.id,
  )) as Automation
  expect(a.subscribers).toEqual([caller.id])
  const prompt = (await f.action(
    'create',
    { name: 'Prompt', prompt: 'Hello', schedule: 'every 1d' },
    caller.id,
  )) as Automation
  expect(prompt.subscribers).toEqual([])
})

it("starts the watcher in the project root, not in the creating branch's worktree", async () => {
  const f = await fixture()
  const branch = await f.opened.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(AgentDoc, branch.id)).cwd = '/removed/worktree'
  }, context)
  const a = (await f.action(
    'create',
    { name: 'Watch', ask: 'Watch a PR' },
    branch.id,
  )) as Automation
  const watcher = (await f.opened.harness.conversation(a.script!.conversationId, context))!
  expect((await watcher.agent(context)).cwd).toBe(f.prepared.projectRoot)
})

it('removes the prompt on an empty update only while subscribers remain', async () => {
  const f = await fixture()
  const caller = await f.opened.harness.createConversation(
    { ownership: { kind: 'ownerless' } },
    context,
  )
  const only = (await f.action('create', {
    name: 'Prompt only',
    prompt: 'Hello',
    schedule: 'every 1d',
  })) as Automation
  await expect(f.action('update', { id: only.id, prompt: '' })).rejects.toThrow('At least one')
  expect((await f.records())[0].prompt).toBe('Hello')
  const both = (await f.action(
    'create',
    { name: 'Both', prompt: 'Hello', schedule: 'every 1d', subscribers: [caller.id] },
    caller.id,
  )) as Automation
  const cleared = (await f.action('update', { id: both.id, prompt: '' })) as Automation
  expect(cleared.prompt).toBeUndefined()
  expect(cleared.subscribers).toEqual([caller.id])
  await expect(
    f.action('create', { name: 'Empty', prompt: '', schedule: 'every 1d' }),
  ).rejects.toThrow('At least one')
})

it('replaces subscribers on update instead of dropping them', async () => {
  // A prompt automation updated with subscribers: ["@ultimate"] kept none, so its runs reached no one.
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
    prompt: 'Hello',
    schedule: 'every 1d',
  })) as Automation
  const added = (await f.action('update', {
    id: a.id,
    prompt: 'Hello again',
    subscribers: [`#${first}`, second],
  })) as Automation
  expect(added.subscribers).toEqual([first, second])
  expect(
    ((await f.action('update', { id: a.id, subscribers: [] })) as Automation).subscribers,
  ).toEqual([])
  await f.action('update', { id: a.id, prompt: '', subscribers: [first] })
  await expect(f.action('update', { id: a.id, subscribers: [] })).rejects.toThrow('At least one')
  await expect(f.action('update', { id: a.id, subscribers: [99999] })).rejects.toThrow(
    'Unknown subscriber',
  )
  const [kept] = await f.records()
  expect([kept.prompt, kept.subscribers]).toEqual([undefined, [first]])
})

it('migrates schedule records saved before scripts and subscribers', async () => {
  const f = await fixture()
  const now = Date.now()
  // The ledger as the previous automations version wrote it: exactly these keys.
  const Old = defineDoc<{ next: number; automations: Record<string, JsonObject> }>({
    kind: 'ultimate.automations',
    checkpointWhen: () => false,
    version: 1,
    scope: 'session',
    initial: () => ({ next: 1, automations: {} }),
  })
  const old = (id: string, schedule: JsonObject, firedAt?: number) => ({
    id,
    name: `Old ${id}`,
    prompt: 'Hello',
    schedule,
    enabled: false,
    createdAt: now - 3_600_000,
    updatedAt: now - 3_600_000,
    runs: firedAt ? [{ id: `run-${id}`, firedAt, status: 'done', finishedAt: firedAt }] : [],
    agent: 'writer',
  })
  await f.opened.harness.commit(async (tx) => {
    const ledger = await tx.doc(Old)
    ledger.next = 3
    ledger.automations.A1 = old(
      'A1',
      { kind: 'at', time: new Date(now - 60_000).toISOString() },
      now - 60_000,
    )
    ledger.automations.A2 = old('A2', { kind: 'every', ms: 600_000 })
  }, context)
  await f.reopen()

  const listed = (await f.action('list')) as Automation[]
  expect(listed.map((a) => [a.id, a.subscribers, a.fires, a.lastFireAt])).toEqual([
    ['A1', [], 1, now - 60_000],
    ['A2', [], 0, undefined],
  ])
  const renamed = (await f.action('update', { id: 'A2', name: 'Renamed' })) as Automation
  expect(renamed).toMatchObject({ name: 'Renamed', subscribers: [], fires: 0 })
  const resumed = (await f.action('resume', { id: 'A2' })) as Automation
  expect(resumed.enabled).toBe(true)
  expect(resumed.nextAt).toBe(now + 600_000)
  expect(((await f.action('pause', { id: 'A2' })) as Automation).enabled).toBe(false)
  await expect(f.action('resume', { id: 'A1' })).rejects.toThrow('update the time first')
})

it('preserves the next interval fire on rename, even when the same schedule is supplied', async () => {
  const f = await fixture()
  const a = (await f.action('create', {
    name: 'Before',
    prompt: 'Hello',
    schedule: 'every 1d',
  })) as Automation
  await vi.advanceTimersByTimeAsync(50)
  const renamed = (await f.action('update', {
    id: a.id,
    name: 'After',
    schedule: 'every 1d',
  })) as Automation
  expect(renamed.nextAt).toBe(a.nextAt)
  const reordered = (await f.action('update', {
    id: a.id,
    prompt: 'Updated',
    schedule: { ms: 86400000, kind: 'every' },
  })) as Automation
  expect(reordered.nextAt).toBe(a.nextAt)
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
