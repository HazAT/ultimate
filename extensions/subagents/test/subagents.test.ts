import { fauxProvider } from '@earendil-works/pi-ai/providers/faux'
// First: helpers mocks the faux provider's token pacing, which must apply before the server modules load.
import {
  apis,
  eventHost,
  idleNeed,
  openers,
  until,
  temp,
  removeTemp,
  createTestExtensionHost,
} from '../../../test/helpers.ts'
import type { Api } from '../../../shared/extension-api.ts'
import { awaitWithContext } from '@earendil-works/chord/context'
import { projectSettings } from '../../../lib/project-setup.ts'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  fauxAssistantMessage,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import {
  AssistantEntry,
  configure,
  defineExtension,
  defineTool,
  InboxDoc,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Extension, Task, ToolRegistration } from '@earendil-works/pi-durable'
import type { Context } from '@earendil-works/chord/context'
import type { JsonValue } from '@earendil-works/chord/json'
import { obj } from '@earendil-works/pi-schema'
import { CodingTools } from '@earendil-works/pi-durable/tools'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { afterEach, describe, expect, it } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import { emit } from '../../../server/events.ts'
import type { OpenHost } from '../../../server/harness.ts'
import subagents, { actions } from '../server.ts'
import messages from '../../messages/server.ts'
import watchdog from '../../watchdog/server.ts'
import { ChildFailures, Runs, Standing, Started, Subagents } from '../api.ts'
import { ConversationsApi } from '../../conversations/api.ts'
import { concludedIn, ownerIn } from '../../conversations/projection.ts'
import type { ActionContext } from '../../../server/actions.ts'
import codemode from '../../codemode/server.ts'
import { Metadata } from '../../../server/metadata.ts'
import { UiState } from '../../../shared/ui-state.ts'
import { discoverAgents } from '../../../lib/agents.ts'
import { ProjectTrustStore } from '@earendil-works/pi-coding-agent'

const directories: string[] = []
const hosts: OpenHost[] = []
afterEach(async () => {
  // Both lists before the first await, so a hook past its timeout cannot delete the next test's folders.
  const closing = hosts.splice(0)
  const taken = directories.splice(0)
  for (const host of closing) await host.close()
  for (const path of taken) await removeTemp(path)
})
const definition = (body = 'Original instructions') =>
  `---\nname: scout\ndescription: Search\ntools: [read, bash]\n---\n${body}\n`
async function directory() {
  const path = await temp('ultimate-subagents-')
  directories.push(path)
  return path
}
async function fixture(
  extension?: Extension,
  observe?: (transcript: Parameters<FauxResponseFactory>[0]) => void,
  reportGate?: { promise: Promise<void>; entered: boolean; phase?: string },
  respond?: (
    transcript: Parameters<FauxResponseFactory>[0],
  ) => ReturnType<FauxResponseFactory> | undefined,
  failures?: 'watchdog' | 'held',
  options: { routes?: false } = {},
) {
  const ultimateRoot = await directory()
  const userHome = await directory()
  await mkdir(join(ultimateRoot, 'agents'))
  await writeFile(
    join(ultimateRoot, 'agents/scout.md'),
    extension ? definition().replace('tools: [read, bash]\n', '') : definition(),
  )
  await mkdir(join(ultimateRoot, '.pi'))
  await writeFile(
    join(ultimateRoot, '.pi/settings.json'),
    JSON.stringify({ retry: { baseDelayMs: 1 } }),
  )
  const errors: string[] = []
  const resources = new Map<string, unknown>()
  const resource = <T>(key: string, create: () => T) =>
    (resources.get(key) ?? resources.set(key, create()).get(key)) as T
  const prepared = await prepareHarness({
    report: (notice) => {
      if (notice.level === 'error') errors.push(notice.message)
    },
    ultimateRoot,
    userHome,
    home: join(ultimateRoot, 'home'),
    faux: fauxProvider(),
  })
  prepared.registry.install(CodingTools)
  if (extension) prepared.registry.install(extension)
  let opened: OpenHost | undefined
  const lifecycle = openers()
  const services = apis()
  const need = <S>(api: Api<string, S>) =>
    services.provided.has(api.name) ? services.need(api) : idleNeed(api)
  const idle = idleNeed(ConversationsApi)
  services.implement(
    ConversationsApi,
    new Proxy(idle, {
      get: (target, key) =>
        key === 'concludedIn'
          ? concludedIn
          : key === 'ownerIn'
            ? ownerIn
            : Reflect.get(target, key),
    }),
  )
  const events = eventHost(() => opened!.harness, 'messages')
  const backend = subagents({
    projectSettings: () => projectSettings(prepared.projectRoot, prepared.userHome),
    ...prepared,
    harness: () => opened!.harness,
    metadata: Metadata,
    implement: services.implement,
    want: services.want,
    need,
    resource,
    extensions: () => [],
    notice: () => {},
    onOpen: lifecycle.onOpen,
    emit,
  })
  const board = messages(
    createTestExtensionHost({
      ...prepared,
      harness: () => opened!.harness,
      metadata: Metadata,
      implement: () => {},
      want: services.want,
      need: (api: Api<string, unknown>) =>
        api.name === 'subagents' || api.name === 'conversations'
          ? services.need(api)
          : idleNeed(api),
      resource,
      emit: events.emit,
      react: events.react,
      onOpen: lifecycle.onOpen,
      onClose: () => {},
      notice: (message: string) => errors.push(message),
      conversations: () => [],
      doc: () => undefined,
    }),
  )
  const gated = (installed: Extension, name: string, phase: string): Extension => ({
    ...installed,
    tasks: installed.tasks!.map((task) => {
      if (task.definition.name !== name) return task
      const wrapped = task as unknown as Task<JsonValue, { phase: string }, JsonValue, object>
      const run = wrapped.definition.phases[phase]
      return {
        definition: {
          ...wrapped.definition,
          phases: {
            ...wrapped.definition.phases,
            [phase]: async (...args: Parameters<typeof run>) => {
              reportGate!.entered = true
              await awaitWithContext(reportGate!.promise, args[2])
              await run(...args)
            },
          },
        },
      }
    }),
  })
  const instructionGated = reportGate?.phase !== undefined
  prepared.registry.install(
    instructionGated ? gated(backend, 'ultimate.subagent-reporter', reportGate.phase!) : backend,
  )
  const withoutRoutes = (installed: Extension): Extension => ({
    ...installed,
    hooks: installed.hooks!.map((registered) => {
      const { onYield: _routes, ...handlers } = registered.handlers as Record<string, unknown>
      return { ...registered, handlers }
    }),
  })
  const routed = options.routes === false ? withoutRoutes(board) : board
  prepared.registry.install(
    reportGate && !instructionGated ? gated(routed, 'board.delivery', 'deliver') : routed,
  )
  if (failures === 'held')
    services.implement(ChildFailures, {
      holds: (reason) => reason === 'model_error' || reason === 'no_model',
      continues: (input) => input.requestId?.startsWith('watchdog-retry:') === true,
      continuations: async () => [],
    })
  if (failures === 'watchdog')
    prepared.registry.install(
      watchdog(
        createTestExtensionHost({
          ...prepared,
          harness: () => opened!.harness,
          metadata: Metadata,
          implement: services.implement,
          need,
          notice: (message: string) => errors.push(message),
          onOpen: lifecycle.onOpen,
          emit,
        }),
      ),
    )
  prepared.registry.install(
    codemode({
      ...prepared,
      access: { allow: () => () => {} },
      notice: () => {},
      implement: () => {},
      need: () => {
        throw new Error('Not used')
      },
      want: () => undefined,
      catalogue: () => ({ apis: [], missing: [], cycles: [] }),
      trace: {
        query: () => [],
        page: () => ({ rows: [], last: 0 }),
        tree: () => [],
        polls: () => [],
      },
      resource: (_key, create) => create(),
      onOpen: () => {},
      onClose: () => {},
      onLoadError: () => {},
      onBeforeLoad: () => {},
      coreChanged: () => false,
      harness: () => opened!.harness,
      system: () => {
        throw new Error('Not used')
      },
      conversations: () => [],
      emit: () => {
        throw new Error('Not used')
      },
      react: () => {},
      eventLog: { recent: async () => [], reactors: async () => [] },
      projects: async () => [],
      extensions: () => [],
      invoke: async () => {
        throw new Error('Not used')
      },
      reloadExtensions: async () => {},
      projectSetup: async () => ({ config: false, decision: null }),
      projectSettings: async () => ({}),
      projectExtensions: async () => [],
      setProjectDecision: async () => {},
      doc: () => undefined,
      metadata: Metadata,
    }),
  )
  const route: FauxResponseFactory = (transcript) => {
    observe?.(transcript)
    prepared.faux!.appendResponses([route])
    if (respond) {
      const response = respond(transcript)
      if (response) return response
    }
    const last = transcript.messages.findLast((message) => message.role !== 'system')!
    const text =
      typeof last.content === 'string'
        ? last.content
        : last.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
    if (last.role === 'user' && text.startsWith('CODE '))
      return fauxAssistantMessage([fauxToolCall('codemode', { code: text.slice(5) })], {
        stopReason: 'toolUse',
      })
    if (last.role === 'user' && text === 'HOLD')
      return fauxAssistantMessage([fauxToolCall('hold', {})], { stopReason: 'toolUse' })
    if (last.role === 'user' && /(^|\n)WORK(\n|$)/.test(text))
      return fauxAssistantMessage([fauxText('Read the code so far'), fauxToolCall('hold', {})], {
        stopReason: 'toolUse',
      })
    if (last.role === 'user' && text.startsWith('MESSAGE '))
      return fauxAssistantMessage([fauxToolCall('message', JSON.parse(text.slice(8)))], {
        stopReason: 'toolUse',
      })
    if (last.role === 'user' && text.startsWith('CALL '))
      return fauxAssistantMessage([fauxToolCall('subagent', JSON.parse(text.slice(5)))], {
        stopReason: 'toolUse',
      })
    if (last.role === 'user' && text.startsWith('[subagent'))
      return fauxAssistantMessage([fauxText('Report received')])
    return fauxAssistantMessage([
      fauxText(last.role === 'toolResult' ? `Result: ${text}` : `Child: ${text}`),
    ])
  }
  prepared.faux!.setResponses([route])
  const open = async () => {
    opened = await prepared.open()
    const close = opened.close.bind(opened)
    opened.close = async () => {
      await lifecycle.close()
      await events.stop()
      await close()
    }
    hosts.push(opened)
    await events.start()
    await lifecycle.open()
    return opened
  }
  await open()
  return {
    prepared,
    resource,
    opened: opened!,
    ultimateRoot,
    userHome,
    errors,
    reopen: open,
    lifecycle,
  }
}
async function call(opened: OpenHost, args: Record<string, unknown>) {
  await (
    await opened.root.submit({ type: 'input', content: `CALL ${JSON.stringify(args)}` }, context)
  ).wait(context)
  const view = await opened.root.context(context)
  const tool = view.entries.filter((entry) => entry.kind === 'pi.tool-result').at(-1)!
  const result = tool.model?.[0]
  const text =
    result?.role === 'toolResult'
      ? result.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
      : ''
  return { tool, text }
}
it('runs root -> forked review lead -> parallel leaves -> lead -> root with scoped ownership', async () => {
  const range = `${'a'.repeat(40)}..${'b'.repeat(40)}`
  const task = `Review ${range}; acceptance: read-only review`
  const seen: Parameters<FauxResponseFactory>[0][] = []
  const f = await fixture(
    undefined,
    (transcript) => seen.push(transcript),
    undefined,
    (transcript) => {
      const last = transcript.messages.findLast((message) => message.role !== 'system')!
      if (last.role === 'user' && last.content === 'TEAM')
        return fauxAssistantMessage(
          ['astra', 'sol'].map((agent) =>
            fauxToolCall('subagent', {
              action: 'start',
              agent,
              task,
            }),
          ),
          { stopReason: 'toolUse' },
        )
      if (last.role === 'user' && last.content === task)
        return fauxAssistantMessage(`APPROVED ${range}`)
      if (
        (last.role === 'toolResult' ||
          (last.role === 'user' &&
            typeof last.content === 'string' &&
            last.content.startsWith('[subagent'))) &&
        transcript.messages.some((message) => message.role === 'user' && message.content === 'TEAM')
      ) {
        const results = transcript.messages.filter((message) => message.role === 'toolResult')
        const yielded = results.findLast((message) =>
          JSON.stringify(message.content).includes('Wait yielded'),
        )
        const completed = results.filter((message) =>
          JSON.stringify(message.content).includes(`APPROVED ${range}`),
        )
        if (completed.length < 2 && yielded?.role === 'toolResult')
          return fauxAssistantMessage(
            [
              fauxToolCall('subagent', {
                action: 'wait',
                id: (yielded.details as { conversationId: number }).conversationId,
              }),
            ],
            { stopReason: 'toolUse' },
          )
        return fauxAssistantMessage(
          `Synthesis ${completed.map((message) => JSON.stringify(message.content)).join(' ')}`,
        )
      }
      return undefined
    },
  )
  for (const name of ['lead', 'astra', 'sol', 'omitted'])
    await writeFile(
      join(f.ultimateRoot, `agents/${name}.md`),
      `---\nname: ${name}\ndescription: ${name}\n${name === 'omitted' ? '' : `tools: [read, bash${name === 'lead' ? ', subagent' : ''}]\n`}---\nAssigned ${name} role\n`,
    )
  await call(f.opened, { action: 'start', agent: 'scout', task: 'prior child' })
  const result = await call(f.opened, { action: 'start', agent: 'lead', task: 'TEAM', fork: true })
  expect(result.text).toContain('Synthesis')
  expect(result.text).toContain('faux/faux-1')
  expect(result.text).toContain(range)
  const rootChildren = await children(f.opened)
  expect(rootChildren.map((child) => child.agent)).toEqual(['scout', 'lead'])
  const leadId = rootChildren[1].conversationId
  const lead = (await f.opened.harness.conversation(leadId, context))!
  const leadAgent = await lead.agent(context)
  expect(result.text.match(/APPROVED/g)?.length).toBe(2)
  expect(leadAgent.tools.map((tool) => tool.name)).toEqual(['read', 'bash', 'subagent'])
  expect(leadAgent.extensions.some((extension) => extension.name === 'subagents')).toBe(true)
  const leadIndex = (await f.opened.harness.snapshot(Subagents, leadId, context))!
  expect(
    Object.values(leadIndex.agents)
      .map((child) => child.agent)
      .toSorted(),
  ).toEqual(['astra', 'sol'])
  expect(Object.keys(leadIndex.actions)).toHaveLength(2)
  for (const child of Object.values(leadIndex.agents)) {
    const leaf = (await f.opened.harness.conversation(child.conversationId, context))!
    const agent = await leaf.agent(context)
    expect(agent.tools.map((tool) => tool.name)).toEqual(['read', 'bash'])
    expect(agent.extensions.some((extension) => extension.name === 'subagents')).toBe(false)
    await (
      await leaf.submit(
        {
          type: 'input',
          content: `CALL ${JSON.stringify({ action: 'start', agent: 'scout', task: 'forbidden' })}`,
        },
        context,
      )
    ).wait(context)
    expect(await f.opened.harness.snapshot(Subagents, leaf.id, context)).toBeUndefined()
    const denial = await call(f.opened, { action: 'wait', id: leaf.id })
    expect(denial.text).toContain('id must identify a child')
  }
  const leadTranscript = seen.find((transcript) =>
    transcript.messages.some((message) => message.role === 'user' && message.content === 'TEAM'),
  )!
  expect(JSON.stringify(leadTranscript.messages)).toContain('Available definitions')
  await call(f.opened, { action: 'start', agent: 'omitted', task: 'no delegation' })
  const omittedId = (await children(f.opened)).at(-1)!.conversationId
  const omitted = (await f.opened.harness.conversation(omittedId, context))!
  expect((await omitted.agent(context)).tools.some((tool) => tool.name === 'subagent')).toBe(false)
  expect(
    (await omitted.agent(context)).extensions.some((extension) => extension.name === 'subagents'),
  ).toBe(false)
  await (
    await omitted.submit(
      {
        type: 'input',
        content: `CALL ${JSON.stringify({ action: 'start', agent: 'scout', task: 'forbidden' })}`,
      },
      context,
    )
  ).wait(context)
  expect(await f.opened.harness.snapshot(Subagents, omittedId, context)).toBeUndefined()
})

it('names the definitions when start omits agent, for every argument shape seen in the trace', async () => {
  const f = await fixture()
  for (const shape of [
    {},
    { background: true },
    { background: true, isolate: 'none' },
    { background: true, fork: true, isolate: 'worktree' },
  ]) {
    const result = await call(f.opened, { action: 'start', task: 'Review', ...shape })
    expect(result.text).toContain('Unknown agent: undefined. Pass agent: one of scout')
  }
  expect(await children(f.opened)).toHaveLength(0)
})

it('starts a definition with a named deferred tool loaded', async () => {
  const tool = defineTool({
    name: 'deferred_tool',
    description: 'A tool loaded only when requested',
    deferred: true,
    parameters: obj({}),
    execute: async () => ({ output: [] }),
  })
  const f = await fixture(defineExtension({ name: 'fixture', tools: [tool] }))
  await writeFile(
    join(f.ultimateRoot, 'agents/scout.md'),
    definition().replace('tools: [read, bash]', 'tools: [read, deferred_tool]'),
  )
  const parent = await f.opened.root.agent(context)
  expect(parent.tools.map(({ name }) => name)).not.toContain(tool.name)
  expect(parent.deferred.map(({ name }) => name)).toContain(tool.name)
  const result = await call(f.opened, { action: 'start', agent: 'scout', task: 'Start scout' })
  expect(result.text).toContain('Child: Start scout')
  const [{ conversationId }] = await children(f.opened)
  const child = (await f.opened.harness.conversation(conversationId, context))!
  expect((await child.agent(context)).tools.map(({ name }) => name)).toContain(tool.name)
})

// Named definitions resolve against the host's registered tools, not their parent's subset.
it('gives a named definition host tools its parent lacks, including deferred ones, while keeping parent model and cwd', async () => {
  const lookup = defineTool({
    name: 'web_lookup',
    description: 'Look something up',
    parameters: obj({}),
    execute: async () => ({ output: [] }),
  })
  const scan = defineTool({
    name: 'diff_scan',
    description: 'Scan a diff',
    deferred: true,
    parameters: obj({}),
    execute: async () => ({ output: [] }),
  })
  const f = await fixture(defineExtension({ name: 'fixture', tools: [lookup, scan] }))
  await writeFile(
    join(f.ultimateRoot, 'agents/lead.md'),
    '---\nname: lead\ndescription: lead\ntools: [read, bash, subagent]\n---\nLead.\n',
  )
  await writeFile(
    join(f.ultimateRoot, 'agents/member.md'),
    '---\nname: member\ndescription: member\ntools: [read, web_lookup, diff_scan]\n---\nReview.\n',
  )
  const team = `CALL ${JSON.stringify({ action: 'start', agent: 'member', task: 'Review' })}`
  const started = await call(f.opened, { action: 'start', agent: 'lead', task: team })
  expect(started.text).toContain('Child: Review')
  const [{ conversationId: leadId }] = await children(f.opened)
  const lead = await (await f.opened.harness.conversation(leadId, context))!.agent(context)
  expect(lead.tools.map((tool) => tool.name)).toEqual(['read', 'bash', 'subagent'])
  const leadIndex = (await f.opened.harness.snapshot(Subagents, leadId, context))!
  const [{ conversationId: memberId }] = Object.values(leadIndex.agents)
  const member = await (await f.opened.harness.conversation(memberId, context))!.agent(context)
  expect(member.tools.map((tool) => tool.name).toSorted()).toEqual([
    'diff_scan',
    'read',
    'web_lookup',
  ])
  expect(member.model).toEqual(lead.model)
  expect(member.cwd).toBe(lead.cwd)
})

it('silently skips unregistered tools listed by a named definition', async () => {
  const f = await fixture()
  await writeFile(
    join(f.ultimateRoot, 'agents/reviewer.md'),
    '---\nname: reviewer\ndescription: reviewer\ntools: [read, bash, disabled_ext_tool]\n---\nReview.\n',
  )
  const started = await call(f.opened, { action: 'start', agent: 'reviewer', task: 'Check diff' })
  expect(started.text).toContain('Child: Check diff')
  const [{ conversationId }] = await children(f.opened)
  const reviewer = await (await f.opened.harness.conversation(conversationId, context))!.agent(
    context,
  )
  expect(reviewer.tools.map((tool) => tool.name)).toEqual(['read', 'bash'])
})

it('still bounds ad-hoc subagents by their parent tools', async () => {
  const lookup = defineTool({
    name: 'web_lookup',
    description: 'Look something up',
    parameters: obj({}),
    execute: async () => ({ output: [] }),
  })
  const f = await fixture(defineExtension({ name: 'fixture', tools: [lookup] }))
  await writeFile(
    join(f.ultimateRoot, 'agents/lead.md'),
    '---\nname: lead\ndescription: lead\ntools: [read, bash, subagent]\n---\nLead.\n',
  )
  const missing = await call(f.opened, {
    action: 'start',
    label: 'unknown-tool',
    tools: ['read', 'missing'],
    task: 'Check',
  })
  expect(missing.text).toContain(
    "unknown-tool requested missing, which this agent lacks; an ad-hoc subagent gets only its parent's tools",
  )
  expect(await children(f.opened)).toHaveLength(0)

  const escalate = `CALL ${JSON.stringify({ action: 'start', label: 'escalate', tools: ['read', 'web_lookup'], task: 'Lookup' })}`
  const refused = await call(f.opened, { action: 'start', agent: 'lead', task: escalate })
  expect(refused.text).toContain(
    "escalate requested web_lookup, which this agent lacks; an ad-hoc subagent gets only its parent's tools",
  )
  const [{ conversationId: leadId }] = await children(f.opened)
  expect(await f.opened.harness.snapshot(Subagents, leadId, context)).toEqual({
    agents: {},
    actions: {},
  })

  const inherited = `CALL ${JSON.stringify({ action: 'start', label: 'narrow', isolate: 'none', task: 'Inspect' })}`
  const narrowed = await call(f.opened, {
    action: 'message',
    id: leadId,
    text: inherited,
  })
  expect(narrowed.text).toContain('Child: Inspect')
  const leadIndex = (await f.opened.harness.snapshot(Subagents, leadId, context))!
  const [{ conversationId: adhocId }] = Object.values(leadIndex.agents)
  const adhoc = await (await f.opened.harness.conversation(adhocId, context))!.agent(context)
  expect(adhoc.tools.map((tool) => tool.name)).toEqual(['read', 'bash'])
})

it('names the actual model when a named agent falls back to its parent', async () => {
  const f = await fixture()
  await writeFile(
    join(f.ultimateRoot, 'agents/planner.md'),
    '---\nname: planner\ndescription: Plans\nfamily: review\n---\nPlan.',
  )
  const result = await call(f.opened, { action: 'start', agent: 'planner', task: 'Plan' })
  expect(result.text).toContain('openai-codex/gpt-6-astra unavailable')
  expect(result.text).toContain('running on faux/faux-1')
})

it('makes an agent on the fly from the call, read-only without a worktree, and refuses a model without a login', async () => {
  const f = await fixture()
  const noLogin = await call(f.opened, {
    action: 'start',
    label: 'dead-code scan',
    family: 'review',
    tools: ['read', 'bash'],
    task: 'Scan',
  })
  expect(noLogin.text).toContain('No login for openai-codex/gpt-6-astra (family review)')
  expect(await children(f.opened)).toHaveLength(0)
  await call(f.opened, {
    action: 'start',
    label: 'dead-code scan',
    model: 'faux/faux-1',
    thinking: 'low',
    tools: ['read', 'bash'],
    instructions: 'List unused exports.',
    task: 'Scan',
  })
  const [child] = await children(f.opened)
  expect(child.agent).toBe('dead-code scan')
  const agent = await (await f.opened.harness.conversation(child.conversationId, context))!.agent(
    context,
  )
  expect(agent.tools.map((tool) => tool.name).toSorted()).toEqual(['bash', 'read'])
  expect(agent.model).toEqual({ provider: 'faux', modelId: 'faux-1' })
  expect(agent.instructions).toMatch(/^You were made for one task[\s\S]*List unused exports\.$/)
  expect(agent.cwd).toBe((await f.opened.root.agent(context)).cwd)
  expect(await f.opened.harness.snapshot(Runs, f.opened.root.id, context)).toEqual({
    [child.conversationId]: { model: 'faux-1', provider: 'faux', thinking: 'off', adhoc: true },
  })
  expect(await f.opened.harness.snapshot(Metadata, child.conversationId, context)).toMatchObject({
    label: 'dead-code scan',
  })
})

// Six subagent starts in a folder that is not a git repository hit a raw git error (#571826).
it('refuses an isolated start outside a git repository, naming the fix', async () => {
  const f = await fixture()
  const refused = await call(f.opened, {
    action: 'start',
    label: 'builder',
    model: 'faux/faux-1',
    tools: ['read', 'edit'],
    instructions: 'Build it.',
    task: 'Build',
  })
  expect(refused.text).toContain(
    'Isolation needs a Git repository: pick a repo, or start with `isolate: none`',
  )
  expect(await children(f.opened)).toHaveLength(0)
})

// 6 of 11 recent subagent failures named a definition and passed its brief as instructions (#1227388).
it('refuses a definition with instructions, naming the fix: the brief goes in task', async () => {
  const f = await fixture()
  const refused = await call(f.opened, {
    action: 'start',
    agent: 'scout',
    instructions: 'Find the callers of start.',
  })
  expect(refused.text).toContain(
    "scout brings its own instructions and tools: keep agent: 'scout', leave out instructions and tools, and put the brief in task",
  )
  expect(await children(f.opened)).toHaveLength(0)
})

// #1243367 started coordinator #1255253 as its subagent; without subagent or submit it reviewed its own diff.
it('refuses a coordinator subagent outside @ultimate, naming the fix: ask @ultimate for a branch', async () => {
  const f = await fixture()
  await writeFile(
    join(f.ultimateRoot, 'agents/coordinator.md'),
    '---\nname: coordinator\ndescription: Coordinates\n---\nCoordinate.\n',
  )
  const refused = await call(f.opened, { action: 'start', agent: 'coordinator', task: 'Follow up' })
  expect(refused.text).toContain('message @ultimate to ask for a branch')
  expect(await children(f.opened)).toHaveLength(0)
  await f.opened.harness.commit(async (tx) => {
    ;(await tx.doc(Standing, ROOT_CONVERSATION_ID)).ultimate = f.opened.root.id
  }, context)
  const started = await call(f.opened, { action: 'start', agent: 'coordinator', task: 'Go' })
  expect(started.text).not.toContain('message @ultimate')
  expect(await children(f.opened)).toHaveLength(1)
})

it("routes a leaf's report only to its lead, and the lead's answer to it on to the root", async () => {
  const f = await gatedFixture()
  await writeFile(
    join(f.ultimateRoot, 'agents/lead.md'),
    '---\nname: lead\ndescription: Lead\ntools: [read, bash, subagent, hold]\n---\nLead role\n',
  )
  await call(f.opened, { action: 'start', agent: 'lead', task: 'Ready' })
  const leadId = (await children(f.opened))[0].conversationId
  await call(f.opened, {
    action: 'message',
    id: leadId,
    text: `CALL ${JSON.stringify({ action: 'start', agent: 'scout', task: 'HOLD', background: true })}`,
  })
  const lead = (await f.opened.harness.conversation(leadId, context))!
  await lead.waitForIdle(context)
  const leafId = Object.values(
    (await f.opened.harness.snapshot(Subagents, leadId, context))!.agents,
  )[0].conversationId
  await until(async () => f.holding.has(leafId))
  expect(await reports(f.opened)).toHaveLength(0)
  f.childGate.release()
  await until(async () => (await reports(f.opened)).length === 1)
  expect((await reports(f.opened, leadId)).map((report) => report.data)).toMatchObject([
    { sender: leafId, kind: 'report' },
  ])
  expect((await reports(f.opened)).map((report) => report.data)).toMatchObject([
    { sender: leadId, kind: 'report', body: expect.stringContaining('Report received') },
  ])
  expect((await children(f.opened)).map((child) => child.conversationId)).toEqual([leadId])
})

it('wait uses stored answer identity even when it differs from the configured profile', async () => {
  const f = await fixture()
  await call(f.opened, { action: 'start', agent: 'scout', task: 'Configured profile' })
  const id = (await children(f.opened))[0].conversationId
  // Faux normalizes response identities, so seed the stored answer to exercise a provider mismatch.
  const answer = await f.opened.harness.commit(
    (tx) =>
      tx.appendEntry(AssistantEntry, id, {
        model: [
          {
            ...fauxAssistantMessage('Provider report'),
            provider: 'actual',
            model: 'different-model',
          },
        ],
      }),
    context,
  )
  const result = await call(f.opened, { action: 'wait', id })
  expect(result.text).toBe('Returned model: actual/different-model\nProvider report')
  expect(result.tool.model?.[0]).toMatchObject({
    details: { answerId: answer.id, outcome: 'answered' },
  })
  expect((await (await f.opened.harness.conversation(id, context))!.agent(context)).model).toEqual({
    provider: 'faux',
    modelId: 'faux-1',
  })
})

it('attributes durable instructions and reports across reopen and forks, never human lookalikes', async () => {
  const f = await fixture()
  await call(f.opened, {
    action: 'start',
    agent: 'scout',
    task: '**Inspect**\n\n- [x] checked',
    background: true,
  })
  await until(async () => (await reports(f.opened)).length > 0)
  const report = (await reports(f.opened))[0]
  const [child] = await children(f.opened)
  const conversation = (await f.opened.harness.conversation(child.conversationId, context))!
  const childView = await conversation.context(context)
  const instruction = childView.entries.find((entry) => entry.kind === 'subagents.instruction')!
  expect(instruction.data).toMatchObject({
    sender: f.opened.root.id,
    kind: 'instruction',
    body: '**Inspect**\n\n- [x] checked',
    agent: 'scout',
  })
  expect(report.data).toMatchObject({
    sender: child.conversationId,
    kind: 'report',
    failed: false,
  })
  expect((report.data as { entry: number }).entry).toBeTypeOf('number')
  const human = await f.opened.root.submit(
    { type: 'input', content: `[subagent ${child.conversationId} (scout) answered] **human**` },
    context,
  )
  const humanRecord = await human.wait(context)
  expect((await f.opened.harness.commit((tx) => tx.entry(humanRecord.entry!), context))?.kind).toBe(
    'pi.user',
  )
  const fork = await f.opened.root.fork(report.id, { ownership: { kind: 'ownerless' } }, context)
  await f.opened.close()
  hosts.splice(hosts.indexOf(f.opened), 1)
  const reopened = await f.reopen()
  const forkView = await (await reopened.harness.conversation(fork.id, context))!.context(context)
  expect(forkView.entries.find((entry) => entry.id === report.id)?.model).toEqual(report.model)
})

it('forwards the images of this turn with the brief a subagent starts from', async () => {
  const f = await fixture()
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'iVBORw0KGgo0AAAA' }
  const brief = { action: 'start', agent: 'scout', task: 'Judge the mockup', images: 'latest' }
  await (
    await f.opened.root.submit(
      { type: 'input', content: [{ type: 'text', text: `CALL ${JSON.stringify(brief)}` }, image] },
      context,
    )
  ).wait(context)
  const [child] = await children(f.opened)
  const conversation = (await f.opened.harness.conversation(child.conversationId, context))!
  const instruction = (await conversation.context(context)).entries.find(
    (entry) => entry.kind === 'subagents.instruction',
  )!
  expect(instruction.data).toMatchObject({ body: 'Judge the mockup', images: 1 })
  expect(instruction.model?.[0].content).toEqual([
    { type: 'text', text: 'Judge the mockup' },
    image,
  ])
})

async function messageChild(opened: OpenHost, to: number, text: string) {
  await (
    await opened.root.submit(
      { type: 'input', content: `MESSAGE ${JSON.stringify({ to: `#${to}`, text })}` },
      context,
    )
  ).wait(context)
}
async function children(opened: OpenHost) {
  return Object.values(
    (await opened.harness.snapshot(Subagents, opened.root.id, context))?.agents ?? {},
  )
}
async function reports(opened: OpenHost, id: ConversationId = opened.root.id) {
  const view = await (await opened.harness.conversation(id, context))!.context(context)
  return view.entries.flatMap((entry) => {
    const data = entry.data as { from?: unknown; text?: string; routed?: number } | undefined
    if (entry.kind !== 'board.message' || typeof data?.from !== 'number') return []
    return [
      {
        id: entry.id,
        model: entry.model,
        data: {
          sender: data.from,
          kind: 'report',
          body: data.text!,
          failed: data.text!.startsWith('Failed:'),
          ...(data.routed === undefined ? {} : { entry: data.routed }),
        },
      },
    ]
  })
}

describe('provider error recovery', () => {
  it('reports a provider failure to the parent itself when nothing takes child failures over', async () => {
    const f = await fixture(undefined, undefined, undefined, (transcript) =>
      transcript.messages.at(-1)?.role === 'user' && transcript.messages.at(-1)?.content === 'fail'
        ? fauxAssistantMessage('', {
            stopReason: 'error',
            errorMessage: 'invalid model configuration',
          })
        : undefined,
    )
    await call(f.opened, { action: 'start', agent: 'scout', task: 'fail', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    const [child] = await children(f.opened)
    expect((await reports(f.opened))[0].model![0].content).toBe(
      `[subagent ${child.conversationId} failed: model_error: invalid model configuration]`,
    )
  })
  it('delivers a successful watchdog retry of a finished child’s one-way message once', async () => {
    {
      const f = await fixture(
        undefined,
        undefined,
        undefined,
        (transcript) =>
          transcript.messages.at(-1)?.role === 'user' &&
          transcript.messages.at(-1)?.content === 'one-way failure'
            ? fauxAssistantMessage('', {
                stopReason: 'error',
                errorMessage: 'Our servers are currently overloaded. Please try again later.',
              })
            : undefined,
        'held',
      )
      await call(f.opened, { action: 'start', agent: 'scout', task: 'initial answer' })
      const [child] = await children(f.opened)
      const handle = (await f.opened.harness.conversation(child.conversationId, context))!
      await (
        await handle.submit(
          {
            type: 'input',
            content: 'one-way failure',
            entry: {
              kind: 'board.message',
              data: { from: f.opened.root.id, reply: false },
            },
          },
          context,
        )
      ).wait(context)
      expect(
        Object.values(
          (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.actions,
        ).map((action) => action.status),
      ).toEqual(['done'])
      const before = (await reports(f.opened)).length
      const opened = f.opened
      await (
        await (await opened.harness.conversation(child.conversationId, context))!.submit(
          {
            type: 'input',
            content: 'recovered one-way answer',
            requestId: 'watchdog-retry:one-way',
          },
          context,
        )
      ).wait(context)
      await until(async () => (await reports(opened)).length === before + 1)
      await opened.harness.waitForIdle(context)
      await opened.close()
      hosts.splice(hosts.indexOf(opened), 1)
      const resumed = await f.reopen()
      await until(async () => (await reports(resumed)).length === before + 1)
      await resumed.harness.waitForIdle(context)
      expect(
        (await reports(resumed)).filter((entry) =>
          JSON.stringify(entry.model).includes('recovered one-way answer'),
        ),
      ).toHaveLength(1)
      await resumed.close()
      hosts.splice(hosts.indexOf(resumed), 1)
      const again = await f.reopen()
      await again.harness.waitForIdle(context)
      expect(await reports(again)).toHaveLength(before + 1)
    }
  })
  it('sends one watchdog card to the actual parent without a reporter failure, and gives the action up', async () => {
    const f = await fixture(
      undefined,
      undefined,
      undefined,
      (transcript) =>
        transcript.messages.at(-1)?.role === 'user' &&
        transcript.messages.at(-1)?.content === 'fail'
          ? fauxAssistantMessage('', {
              stopReason: 'error',
              errorMessage: 'invalid model configuration',
            })
          : undefined,
      'watchdog',
    )
    await call(f.opened, { action: 'start', agent: 'scout', task: 'fail', background: true })
    const failures = async () =>
      (await f.opened.root.context(context)).entries.filter(
        (entry) => entry.kind === 'watchdog.failure',
      )
    await until(async () => (await failures()).length === 1)
    await f.opened.harness.waitForIdle(context)
    expect((await failures())[0].data).toMatchObject({
      conversation: (await children(f.opened))[0].conversationId,
      error: 'invalid model configuration',
      retried: false,
    })
    // Reported, not retried: the action is final, not left `failed` for a retry that never comes.
    expect(
      Object.values(
        (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.actions,
      ).map((action) => action.status),
    ).toEqual(['failed'])
    expect(await reports(f.opened)).toHaveLength(0)
    expect(f.errors).toEqual([])
  })
  it('leaves provider failures to watchdog and delivers its retry answer once', async () => {
    {
      const held = { ...gate(), entered: false, phase: 'deliver' }
      const f = await fixture(
        undefined,
        undefined,
        held,
        (transcript) => {
          const last = transcript.messages.at(-1)!
          if (last.role === 'user' && last.content === 'provider failure')
            return fauxAssistantMessage([], {
              stopReason: 'error',
              errorMessage: 'provider failed',
            })
          return undefined
        },
        'held',
      )
      await call(f.opened, {
        action: 'start',
        agent: 'scout',
        task: 'provider failure',
        background: true,
      })
      await until(async () => held.entered)
      const [child] = await children(f.opened)
      await f.opened.harness.commit(
        (tx) =>
          configure(tx, child.conversationId, {
            model: { provider: 'missing', modelId: 'missing' },
          }),
        context,
      )
      held.release()
      await f.opened.harness.waitForIdle(context)
      await until(async () =>
        Object.values(
          (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.actions,
        ).every((action) => action.status === 'failed'),
      )
      expect(await reports(f.opened)).toHaveLength(0)
      await f.opened.harness.commit(
        (tx) =>
          configure(tx, child.conversationId, { model: { provider: 'faux', modelId: 'faux-1' } }),
        context,
      )
      const handle = (await f.opened.harness.conversation(child.conversationId, context))!
      await (
        await handle.submit(
          { type: 'input', content: 'manual continuation', requestId: 'watchdog-retry:fixture' },
          context,
        )
      ).wait(context)
      await until(async () => (await reports(f.opened)).length === 1)
      await f.opened.harness.waitForIdle(context)
      await f.opened.close()
      hosts.splice(hosts.indexOf(f.opened), 1)
      const resumed = await f.reopen()
      await until(async () => (await reports(resumed)).length === 1)
      await resumed.harness.waitForIdle(context)
      const delivered = await reports(resumed)
      expect(delivered).toHaveLength(1)
      expect(delivered[0].model![0].content).toContain(
        `[subagent ${child.conversationId} (scout) answered]`,
      )
      expect(delivered[0].model![0].content).toContain('manual continuation')
      expect(delivered[0].data).toMatchObject({
        sender: child.conversationId,
        kind: 'report',
      })
      await resumed.close()
      hosts.splice(hosts.indexOf(resumed), 1)
      const again = await f.reopen()
      await again.harness.waitForIdle(context)
      expect(await reports(again)).toHaveLength(1)
      await call(again, { action: 'message', id: handle.id, text: 'reporter continuation' })
      await again.harness.waitForIdle(context)
      expect(
        (await reports(again)).filter((entry) =>
          JSON.stringify(entry.model).includes('reporter continuation'),
        ),
      ).toHaveLength(1)
    }
  })

  it('returns provider failure to foreground start without sending a parent failure report', async () => {
    const f = await fixture(
      undefined,
      undefined,
      undefined,
      (transcript) =>
        transcript.messages.at(-1)?.role === 'user' &&
        transcript.messages.at(-1)?.content === 'fail'
          ? fauxAssistantMessage('', {
              stopReason: 'error',
              errorMessage: 'invalid model configuration',
            })
          : undefined,
      'held',
    )
    const result = await call(f.opened, { action: 'start', agent: 'scout', task: 'fail' })
    expect(result.text).toContain('failed')
    const [child] = await children(f.opened)
    const waited = await call(f.opened, { action: 'wait', id: child.conversationId })
    expect(waited.text).toContain('ended its turn without an answer (error)')
    await f.opened.harness.waitForIdle(context)
    expect(await reports(f.opened)).toHaveLength(0)
  })
})

function gate() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}
async function gatedFixture(reportGate?: { promise: Promise<void>; entered: boolean }) {
  const childGate = gate()
  const parentGate = gate()
  const holding = new Set<number>()
  const gates = new Map<number, ReturnType<typeof gate>>()
  const requests: Parameters<FauxResponseFactory>[0][] = []
  const f = await fixture(
    defineExtension({
      name: 'hold',
      tools: [
        defineTool({
          name: 'hold',
          description: 'Deterministic completion gate',
          parameters: obj({}),
          replay: 'safe',
          execute: async (_args, api, toolContext) => {
            holding.add(api.conversationId)
            await awaitWithContext(
              gates.get(api.conversationId)?.promise ??
                (api.conversationId === 1 ? parentGate.promise : childGate.promise),
              toolContext,
            )
            return { output: [{ type: 'text', text: 'released' }] }
          },
        }),
      ],
    }),
    (request) => {
      requests.push(request)
    },
    reportGate,
    (request) => {
      const { role, content } = request.messages.findLast((message) => message.role !== 'system')!
      if (role !== 'user' || typeof content !== 'string' || !content.startsWith('HELD CALL '))
        return undefined
      holding.add(1)
      return parentGate.promise.then(() =>
        fauxAssistantMessage([fauxToolCall('subagent', JSON.parse(content.slice(10)))], {
          stopReason: 'toolUse',
        }),
      )
    },
  )
  return { ...f, childGate, parentGate, holding, gates, requests }
}
async function startCall(opened: OpenHost, args: Record<string, unknown>) {
  return opened.root.submit({ type: 'input', content: `CALL ${JSON.stringify(args)}` }, context)
}
async function latestResult(opened: OpenHost) {
  const view = await opened.root.context(context)
  return view.entries.filter((entry) => entry.kind === 'pi.tool-result').at(-1)?.model?.[0]
}

it('attributes real queued instructions and reports by submission identity and drops cancellations', async () => {
  const f = await gatedFixture()
  await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
  const [child] = await children(f.opened)
  await until(async () => f.holding.has(child.conversationId))
  await call(f.opened, { action: 'message', id: child.conversationId, text: 'queued instruction' })
  const childHandle = (await f.opened.harness.conversation(child.conversationId, context))!
  await until(
    async () =>
      (await f.opened.harness.snapshot(InboxDoc, child.conversationId, context))!.items.length > 0,
  )
  const instruction = (await f.opened.harness.snapshot(InboxDoc, child.conversationId, context))!
    .items[0]
  expect(instruction).toMatchObject({
    mode: 'steer',
    entry: {
      kind: 'subagents.instruction',
      data: { sender: 1, kind: 'instruction', body: 'queued instruction' },
    },
  })
  const human = await childHandle.submit(
    { type: 'input', content: 'queued instruction', whenBusy: 'followUp' },
    context,
  )
  expect(
    (await f.opened.harness.snapshot(InboxDoc, child.conversationId, context))!.items.find(
      (item) => item.id === human.id,
    ),
  ).not.toHaveProperty('entry')
  await (await f.opened.harness.submission(instruction.id, context))!.abort(context)
  expect(
    (await f.opened.harness.snapshot(InboxDoc, child.conversationId, context))!.items.some(
      (item) => item.id === instruction.id,
    ),
  ).toBe(false)
  await human.abort(context)
  await f.opened.root.submit({ type: 'input', content: 'HOLD' }, context)
  await until(async () => f.holding.has(1))
  f.childGate.release()
  const answerReport = async () =>
    (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.find((item) =>
      String((item.entry?.data as { text?: string } | undefined)?.text).startsWith(
        'Returned model',
      ),
    )
  await until(async () => (await answerReport()) !== undefined)
  const report = (await answerReport())!
  expect(report.entry).toMatchObject({
    kind: 'board.message',
    data: { from: child.conversationId },
  })
  await (await f.opened.harness.submission(report.id, context))!.abort(context)
  expect(
    (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.some(
      (item) => item.id === report.id,
    ),
  ).toBe(false)
  f.parentGate.release()
})

describe('turns without an answer', () => {
  it('reports an empty final turn as a failure, not an answer, and wait says so too', async () => {
    const f = await fixture(undefined, undefined, undefined, (transcript) => {
      const last = transcript.messages.findLast((message) => message.role !== 'system')!
      return last.role === 'user' && last.content === 'EMPTY'
        ? fauxAssistantMessage([fauxThinking('')])
        : undefined
    })
    await call(f.opened, { action: 'start', agent: 'scout', task: 'EMPTY', background: true })
    const [child] = await children(f.opened)
    await until(async () => (await reports(f.opened)).length === 1)
    expect((await reports(f.opened))[0].model?.[0]).toMatchObject({
      content: `[subagent ${child.conversationId} failed: ended its turn without an answer]`,
    })
    expect((await reports(f.opened))[0].data).toMatchObject({
      failed: true,
      body: 'Failed: ended its turn without an answer',
    })
    expect((await call(f.opened, { action: 'wait', id: child.conversationId })).text).toBe(
      `Subagent ${child.conversationId} ended its turn without an answer. Message it to continue.`,
    )
    const foreground = await call(f.opened, { action: 'start', agent: 'scout', task: 'EMPTY' })
    const other = (await children(f.opened)).at(-1)!.conversationId
    expect(foreground.text).toBe(
      `Subagent ${other} ended its turn without an answer. Message it to continue.`,
    )
  })
  it('wakes an idle parent with the answer to its message', async () => {
    const f = await fixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const [child] = await children(f.opened)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    const deliver = async (id: number, content: string) =>
      (
        await handle.submit(
          {
            type: 'input',
            content,
            entry: {
              kind: 'board.message',
              data: {
                id,
                from: f.opened.root.id,
                text: content,
                reply: false,
                delivery: 'followUp',
              },
            },
          },
          context,
        )
      ).wait(context)
    await deliver(1, 'Rebase and report')
    await until(async () => (await reports(f.opened)).length === 2)
    expect((await reports(f.opened))[1].model?.[0]).toMatchObject({
      content: `[subagent ${child.conversationId} (scout) answered] Returned model: faux/faux-1\nChild: Rebase and report`,
    })
    // The report started a parent run, which answered it.
    await f.opened.harness.waitForIdle(context)
    const view = await f.opened.root.context(context)
    const last = view.entries.at(-1)!
    expect(last.model?.[0]).toMatchObject({ role: 'assistant' })
    expect(JSON.stringify(last.model)).toContain('Report received')
  })
  // A worker answered "still running", then its background test run woke it and its final answer was dropped.
  it('reports the answer of a run its own background process woke after the call was answered', async () => {
    const f = await fixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const [child] = await children(f.opened)
    await call(f.opened, { action: 'message', id: child.conversationId, text: 'Finish and report' })
    await until(async () => (await reports(f.opened)).length === 2)
    await f.opened.harness.waitForIdle(context)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    await (
      await handle.submit(
        {
          type: 'input',
          requestId: 'background-ended:tests',
          content: 'Background process group 1 exited with code 0: pnpm test',
          entry: {
            kind: 'coding-tools.background-ended',
            data: { command: 'pnpm test', pgid: 1, exitCode: 0, signal: null, log: '', tail: '' },
          },
        },
        context,
      )
    ).wait(context)
    await until(async () => (await reports(f.opened)).length === 3)
    expect(
      (await reports(f.opened)).map((report) => (report.data as { body: string }).body),
    ).toEqual([
      expect.stringContaining('Child: Ready'),
      expect.stringContaining('Child: Finish and report'),
      expect.stringContaining('Child: Background process group 1 exited'),
    ])
  })
  // The reporter task and its recovery scan carried subagent answers; they now go through messages' route, so a host
  // that stops between the child's answer and its report must still report it once after the restart.
  it('reports an answer once when the host stops between the answer and its report', async () => {
    const held = { ...gate(), entered: false }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    f.childGate.release()
    await until(async () => held.entered)
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    held.release()
    const resumed = await f.reopen()
    await until(async () => (await reports(resumed)).length === 1)
    await resumed.harness.waitForIdle(context)
    expect((await reports(resumed))[0].model?.[0]).toMatchObject({
      content: `[subagent ${child.conversationId} (scout) answered] Returned model: faux/faux-1\nResult: released`,
    })
    await resumed.close()
    hosts.splice(hosts.indexOf(resumed), 1)
    const again = await f.reopen()
    await again.harness.waitForIdle(context)
    expect(await reports(again)).toHaveLength(1)
  })
  // An answer settled under a reporter from before reports went through messages has no route: its settlement reports
  // it, once, beside any route of the same answer. The fixture disables route creation for subagent children.
  it('reports an answer its instruction or message settled without a route exactly once', async () => {
    const f = await fixture(undefined, undefined, undefined, undefined, undefined, {
      routes: false,
    })
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const [child] = await children(f.opened)
    await messageChild(f.opened, child.conversationId, 'Again')
    await until(async () => (await reports(f.opened)).length === 2)
    await f.opened.harness.waitForIdle(context)
    expect(
      await f.opened.harness.commit(
        (tx) => tx.scanTasks({ conversationId: child.conversationId, kind: 'board.route' }, 10),
        context,
      ),
    ).toMatchObject({ items: [] })
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    await resumed.harness.waitForIdle(context)
    expect((await reports(resumed)).map((report) => report.data.body)).toEqual([
      'Returned model: faux/faux-1\nChild: Ready',
      expect.stringMatching(/^Returned model: faux\/faux-1\nChild: Message from #1:\nAgain/),
    ])
  })
  // A coordinator stopped a child while its reports still waited in the coordinator's inbox; each arrived after stop.
  it('drops reports still queued for the parent when it stops the child', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const [child] = await children(f.opened)
    const stop = await f.opened.root.submit(
      {
        type: 'input',
        content: `CODE await tools.hold({}); text(await tools.subagent({action:'stop',id:${child.conversationId}}))`,
      },
      context,
    )
    await until(async () => f.holding.has(f.opened.root.id))
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    for (const pgid of [1, 2])
      await (
        await handle.submit(
          { type: 'input', content: `Background process group ${pgid} exited` },
          context,
        )
      ).wait(context)
    await until(
      async () =>
        (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))!.items.filter(
          (item) =>
            (item.entry?.data as { from?: number } | undefined)?.from === child.conversationId,
        ).length === 2,
    )
    f.parentGate.release()
    await stop.wait(context)
    await f.opened.harness.waitForIdle(context)
    expect(await reports(f.opened)).toHaveLength(1)
  })
  it('reports a one-way message answer once while a later queued follow-up is pending', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const [child] = await children(f.opened)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    const oneWay = await handle.submit(
      {
        type: 'input',
        content: 'HOLD',
        entry: {
          kind: 'board.message',
          data: { id: 1, from: f.opened.root.id, text: 'HOLD', reply: false, delivery: 'followUp' },
        },
      },
      context,
    )
    await until(async () => f.holding.has(child.conversationId))
    await call(f.opened, {
      action: 'message',
      id: child.conversationId,
      text: 'Later follow-up',
      steer: false,
    })
    f.childGate.release()
    const answered = await oneWay.wait(context)
    await until(async () =>
      Object.values(
        (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.actions,
      ).every((action) => action.status !== undefined),
    )
    await until(async () => (await reports(f.opened)).length === 3)
    await f.opened.harness.waitForIdle(context)
    // The follow-up ran after the one-way message's run: two distinct answers, each reported once.
    const answer = answered.status === 'done' ? answered.answer : undefined
    const delivered = (await reports(f.opened)).slice(1).map((entry) => entry.data) as {
      entry: number
      body: string
    }[]
    expect(delivered).toHaveLength(2)
    expect(delivered.filter((report) => report.entry === answer)).toHaveLength(1)
    expect(delivered.find((report) => report.entry !== answer)?.body).toContain(
      'Child: Later follow-up',
    )
  })
  it('delivers the answer that follows a child-side stop exactly once, across reopen', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    // The human stops the child in its own conversation, then tells it to continue.
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    await handle.abort(context)
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    expect((await call(f.opened, { action: 'wait', id: child.conversationId })).text).toMatch(
      /ended its turn without an answer/,
    )
    await (await handle.submit({ type: 'input', content: 'continue' }, context)).wait(context)
    await until(async () => (await reports(f.opened)).length === 2)
    expect((await reports(f.opened)).map((report) => report.model?.[0])).toMatchObject([
      {
        content: `[subagent ${child.conversationId} failed: stopped by the user before it answered]`,
      },
      {
        content: `[subagent ${child.conversationId} (scout) answered] Returned model: faux/faux-1\nChild: continue`,
      },
    ])
    await f.opened.harness.waitForIdle(context)
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    await resumed.harness.waitForIdle(context)
    expect(await reports(resumed)).toHaveLength(2)
  })
  it('reports a child continuation that answered before its interrupted reporter settled', async () => {
    const held = { ...gate(), entered: false, phase: 'settled' }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    const { harness } = f.opened
    const handle = (await harness.conversation(child.conversationId, context))!
    const childActions = async () =>
      Object.values((await harness.snapshot(Subagents, f.opened.root.id, context))!.actions)
    try {
      await until(() => f.holding.has(child.conversationId))
      await handle.abort(context)
      await until(() => held.entered)
      const answer = await (
        await handle.submit({ type: 'input', content: 'continue before settlement' }, context)
      ).wait(context)
      expect(answer.status).toBe('done')
      const [action] = await childActions()
      expect(action.status).toBeUndefined()
      expect(await reports(f.opened)).toHaveLength(0)
      await call(f.opened, {
        action: 'message',
        id: child.conversationId,
        text: 'second parent request',
        background: true,
      })
      const [, newer] = await childActions()
      expect(newer.status).toBeUndefined()
      held.release()
      await Promise.all(
        [action, newer].map(({ reporter }) => harness.waitForTask(reporter, context)),
      )
      expect((await childActions()).slice(0, 2).map(({ status }) => status)).toEqual([
        'interrupted',
        'done',
      ])
      await until(async () => (await reports(f.opened)).length === 3)
      const delivered = (await reports(f.opened)).map((report) => report.data)
      expect(delivered).toEqual(
        expect.arrayContaining(
          ['continue before settlement', 'second parent request'].map((text) =>
            expect.objectContaining({
              body: `Returned model: faux/faux-1\nChild: ${text}`,
              sender: child.conversationId,
              failed: false,
            }),
          ),
        ),
      )
      expect(delivered.filter((report) => (report as { failed?: boolean }).failed)).toEqual([
        expect.objectContaining({ body: 'Failed: stopped by the user before it answered' }),
      ])
    } finally {
      held.release()
    }
  })
  it('reports a continuation that answered before its interrupted reporter settled, across a restart after a newer message', async () => {
    const held = { ...gate(), entered: false, phase: 'settled' }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    try {
      await until(() => f.holding.has(child.conversationId))
      await handle.abort(context)
      await until(() => held.entered)
      await (
        await handle.submit({ type: 'input', content: 'continue before settlement' }, context)
      ).wait(context)
      await call(f.opened, {
        action: 'message',
        id: child.conversationId,
        text: 'second parent request',
        background: true,
      })
      await f.opened.close()
      hosts.splice(hosts.indexOf(f.opened), 1)
      const resumed = await f.reopen()
      held.release()
      const pending = Object.values(
        (await resumed.harness.snapshot(Subagents, resumed.root.id, context))!.actions,
      )
      await Promise.all(
        pending.map(({ reporter }) => resumed.harness.waitForTask(reporter, context)),
      )
      await until(async () => (await reports(resumed)).length === 3)
      await resumed.harness.waitForIdle(context)
      expect((await reports(resumed)).map((report) => report.data)).toEqual(
        expect.arrayContaining(
          ['continue before settlement', 'second parent request'].map((text) =>
            expect.objectContaining({ body: `Returned model: faux/faux-1\nChild: ${text}` }),
          ),
        ),
      )
      expect(await reports(resumed)).toHaveLength(3)
    } finally {
      held.release()
    }
  })
  it('reports a failed run that the parent’s message started, once, across reopen', async () => {
    const f = await fixture(undefined, undefined, undefined, (transcript) =>
      transcript.messages.at(-1)?.role === 'user' &&
      JSON.stringify(transcript.messages.at(-1)?.content).startsWith('"Message from #1:\\nfail\\n')
        ? fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'invalid model' })
        : undefined,
    )
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const [child] = await children(f.opened)
    await messageChild(f.opened, child.conversationId, 'fail')
    await until(async () => (await reports(f.opened)).length === 2)
    expect((await reports(f.opened))[1]).toMatchObject({
      model: [{ content: `[subagent ${child.conversationId} failed: model_error: invalid model]` }],
      data: { failed: true, body: 'Failed: model_error: invalid model' },
    })
    await f.opened.harness.waitForIdle(context)
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    await resumed.harness.waitForIdle(context)
    expect(await reports(resumed)).toHaveLength(2)
  })
  it('reports a person’s Stop with what the child said so far, once, and nothing for the parent’s stop', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'WORK', background: true })
    const [child] = await children(f.opened)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    await until(async () => f.holding.has(child.conversationId))
    await handle.abort(context)
    await until(async () => (await reports(f.opened)).length === 1)
    const stopped = {
      model: [
        {
          content: `[subagent ${child.conversationId} failed: stopped by the user before it answered]\nIts last message:\nRead the code so far`,
        },
      ],
      data: {
        failed: true,
        body: 'Failed: stopped by the user before it answered\n\nIts last message:\nRead the code so far',
      },
    }
    expect((await reports(f.opened))[0]).toMatchObject(stopped)
    // A run the parent's own message started reports a person's Stop too, and the parent's stop not at all.
    f.holding.clear()
    await messageChild(f.opened, child.conversationId, 'WORK')
    await until(async () => f.holding.has(child.conversationId))
    expect((await call(f.opened, { action: 'stop', id: child.conversationId })).text).toBe(
      `Stopped ${child.conversationId}.`,
    )
    f.holding.clear()
    await messageChild(f.opened, child.conversationId, 'WORK')
    await until(async () => f.holding.has(child.conversationId))
    await handle.abort(context)
    await until(async () => (await reports(f.opened)).length === 2)
    await f.opened.harness.waitForIdle(context)
    expect((await reports(f.opened))[1]).toMatchObject(stopped)
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    await resumed.harness.waitForIdle(context)
    expect(await reports(resumed)).toHaveLength(2)
  })
  it('stops the one reporter of an answer two inputs share, so nothing is reported after stop', async () => {
    const open = gate()
    open.release()
    const held = { promise: open.promise, entered: false }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const closed = gate()
    held.promise = closed.promise
    held.entered = false
    const [child] = await children(f.opened)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    const first = await handle.submit({ type: 'input', content: 'HOLD' }, context)
    await until(async () => f.holding.has(child.conversationId))
    const second = await handle.submit(
      { type: 'input', content: 'steered', whenBusy: 'steer' },
      context,
    )
    f.childGate.release()
    await first.wait(context)
    await second.wait(context)
    await until(async () => held.entered)
    expect((await call(f.opened, { action: 'stop', id: child.conversationId })).text).toBe(
      `Stopped ${child.conversationId}.`,
    )
    closed.release()
    await f.opened.harness.waitForIdle(context)
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    await resumed.harness.waitForIdle(context)
    expect(await reports(resumed)).toHaveLength(1)
  })
  it("reports nothing after stop when a steered wake shares the stopped call's answer, and a later wake still reports", async () => {
    const open = gate()
    open.release()
    const held = { promise: open.promise, entered: false }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'Ready', background: true })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    const closed = gate()
    held.promise = closed.promise
    held.entered = false
    const [child] = await children(f.opened)
    await call(f.opened, { action: 'message', id: child.conversationId, text: 'HOLD' })
    await until(async () => f.holding.has(child.conversationId))
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    const wake = await handle.submit(
      { type: 'input', content: 'tests ended', whenBusy: 'steer' },
      context,
    )
    f.childGate.release()
    await wake.wait(context)
    await until(async () => held.entered)
    expect((await call(f.opened, { action: 'stop', id: child.conversationId })).text).toBe(
      `Stopped ${child.conversationId}.`,
    )
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    closed.release()
    await resumed.harness.waitForIdle(context)
    expect(await reports(resumed)).toHaveLength(1)
    const reopened = (await resumed.harness.conversation(child.conversationId, context))!
    await (await reopened.submit({ type: 'input', content: 'later' }, context)).wait(context)
    await until(async () => JSON.stringify(await reports(resumed)).includes('Child: later'))
    expect(
      (await reports(resumed)).map((report) => (report.data as { body: string }).body),
    ).toEqual([expect.stringContaining('Child: Ready'), expect.stringContaining('Child: later')])
  })
  it('keeps a child-side stop when the parent stops the child during the report, and reports the next answer', async () => {
    const held = { ...gate(), entered: false }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    await handle.abort(context)
    // The reporter has recorded the child-side stop and waits in its report phase when the parent stops the child.
    await until(async () => held.entered)
    expect((await call(f.opened, { action: 'stop', id: child.conversationId })).text).toBe(
      `Stopped ${child.conversationId}.`,
    )
    expect(
      Object.values(
        (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.actions,
      ).map((action) => action.status),
    ).toEqual(['interrupted'])
    held.release()
    await (await handle.submit({ type: 'input', content: 'continue' }, context)).wait(context)
    await until(async () => (await reports(f.opened)).length === 1)
    expect((await reports(f.opened))[0].model?.[0]).toMatchObject({
      content: `[subagent ${child.conversationId} (scout) answered] Returned model: faux/faux-1\nChild: continue`,
    })
  })
})

function stopCaptureGate(f: Awaited<ReturnType<typeof gatedFixture>>) {
  const state = { ...gate(), entered: false, enabled: true }
  f.prepared.registry.install(
    defineExtension({
      name: 'stop-gate',
      wraps: [
        {
          kind: 'tool',
          tool: 'subagent',
          wrap: (tool: ToolRegistration): ToolRegistration => ({
            ...tool,
            execute: (args, api, toolContext) =>
              tool.execute(
                args,
                {
                  ...api,
                  memo: (name: string, value: JsonValue | Context, memoContext?: Context) => {
                    const saved =
                      memoContext === undefined
                        ? api.memo(name, value as Context)
                        : api.memo(name, value as JsonValue, memoContext)
                    return saved.then(async (winner) => {
                      if (name === 'stopTarget' && state.enabled) {
                        state.entered = true
                        await awaitWithContext(state.promise, toolContext)
                      }
                      return winner
                    })
                  },
                },
                toolContext,
              ),
          }),
        },
      ],
    }),
  )
  return state
}

describe('subagents', () => {
  it.each(['start', 'message', 'wait'] as const)(
    '%s yields on steer before child completes and reports once',
    async (action) => {
      const f = await gatedFixture()
      let id: number | undefined
      if (action !== 'start') {
        await call(f.opened, {
          action: 'start',
          agent: 'scout',
          task: action === 'wait' ? 'HOLD' : 'facts',
          background: action === 'wait',
        })
        id = (await children(f.opened))[0].conversationId
      }
      const pending = await startCall(
        f.opened,
        action === 'start'
          ? { action, agent: 'scout', task: 'HOLD' }
          : { action, id, ...(action === 'message' ? { text: 'HOLD' } : {}) },
      )
      await until(async () =>
        (await children(f.opened)).some((child) => f.holding.has(child.conversationId)),
      )
      id = (await children(f.opened))[0].conversationId
      const steer = await f.opened.root.submit(
        { type: 'input', content: 'change direction', whenBusy: 'steer' },
        context,
      )
      await steer.wait(context)
      await pending.wait(context)
      expect(await latestResult(f.opened)).toMatchObject({
        details: { conversationId: id, yielded: true },
        isError: false,
      })
      expect(
        (await f.opened.harness.snapshot(LiveDoc, id as ConversationId, context))?.run,
      ).toBeDefined()
      expect(await reports(f.opened)).toHaveLength(0)
      const request = f.requests.findLast((candidate) =>
        candidate.messages.some(
          (message) => message.role === 'user' && message.content === 'change direction',
        ),
      )!
      expect(JSON.stringify(request.messages)).toContain('A yielded wait is not its answer')
      expect(
        request.messages.filter(
          (message) => message.role === 'user' && message.content === 'change direction',
        ),
      ).toHaveLength(1)
      f.childGate.release()
      await until(async () => (await reports(f.opened)).length === 1)
      await f.opened.harness.waitForIdle(context)
      expect(await reports(f.opened)).toHaveLength(1)
      await call(f.opened, { action: 'wait', id })
      expect(await reports(f.opened)).toHaveLength(1)
    },
  )
  it('notes running children before each run while they run, never in the system prompt', async () => {
    const f = await gatedFixture()
    const systemEntries = async () =>
      (await f.opened.root.context(context)).entries.filter((entry) => entry.kind === 'pi.system')
    await call(f.opened, { action: 'list' })
    const before = (await systemEntries()).length
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    await until(async () =>
      (await f.opened.harness.inspect(context)).tasks.some(
        ({ record, state }) =>
          record.kind === 'ultimate.subagent-reporter' && state.kind === 'sleeping',
      ),
    )
    await call(f.opened, { action: 'list' })
    await call(f.opened, { action: 'list' })
    f.childGate.release()
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    await call(f.opened, { action: 'list' })
    const notes = (await f.opened.root.context(context)).entries.flatMap((entry) =>
      entry.kind === 'subagents.note' ? [entry.model?.[0]?.content] : [],
    )
    expect(notes).toEqual(
      Array(2).fill(
        `As this run starts: still running subagents: ${child.conversationId} (scout). Use message, stop, or wait with these IDs; parent stop does not stop them.`,
      ),
    )
    expect(await systemEntries()).toHaveLength(before)
  })
  it('does not wake for followUp, but does wake for an already queued steer', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    const pending = await startCall(f.opened, { action: 'wait', id: child.conversationId })
    await until(
      async () =>
        (await f.opened.harness.snapshot(LiveDoc, f.opened.root.id, context))?.run !== undefined,
    )
    await f.opened.root.submit(
      { type: 'input', content: 'later only', whenBusy: 'followUp' },
      context,
    )
    // The child gate is still closed and the wait has no completed result.
    expect((await pending.status(context)).status).toBe('placed')
    expect((await latestResult(f.opened))?.role).toBe('toolResult')
    expect(await latestResult(f.opened)).not.toMatchObject({ details: { yielded: true } })
    await f.opened.root.submit({ type: 'input', content: 'wake now', whenBusy: 'steer' }, context)
    await pending.wait(context)
    expect(await latestResult(f.opened)).toMatchObject({ details: { yielded: true } })
    f.childGate.release()
    await f.opened.harness.waitForIdle(context)

    const g = await gatedFixture()
    const start = await g.opened.root.submit(
      { type: 'input', content: 'HELD CALL {"action":"start","agent":"scout","task":"HOLD"}' },
      context,
    )
    await until(async () => g.holding.has(1))
    await g.opened.root.submit(
      { type: 'input', content: 'already queued', whenBusy: 'steer' },
      context,
    )
    g.parentGate.release()
    await start.wait(context)
    expect(await latestResult(g.opened)).toMatchObject({ details: { yielded: true } })
    const [agent] = await children(g.opened)
    await until(async () => g.holding.has(agent.conversationId))
    expect(
      (await g.opened.harness.snapshot(LiveDoc, agent.conversationId, context))?.run,
    ).toBeDefined()
    g.childGate.release()
    await until(async () => (await reports(g.opened)).length === 1)
    await g.opened.harness.waitForIdle(context)
    expect(await reports(g.opened)).toHaveLength(1)
  })

  it('finishes normally for followUp without duplicating the answer', async () => {
    const f = await gatedFixture()
    const pending = await startCall(f.opened, { action: 'start', agent: 'scout', task: 'HOLD' })
    await until(async () => f.holding.size === 1)
    const followUp = await f.opened.root.submit(
      { type: 'input', content: 'later only', whenBusy: 'followUp' },
      context,
    )
    expect(
      (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))?.items.map(
        (item) => item.mode,
      ),
    ).toEqual(['followUp'])
    f.childGate.release()
    await pending.wait(context)
    await followUp.wait(context)
    expect(await latestResult(f.opened)).toMatchObject({
      content: [{ type: 'text', text: 'Returned model: faux/faux-1\nResult: released' }],
    })
    expect(await latestResult(f.opened)).not.toMatchObject({ details: { yielded: true } })
    expect(await reports(f.opened)).toHaveLength(0)
  })
  it('wakes a pending wait on another child report without losing either answer', async () => {
    const held = { ...gate(), entered: false }
    const f = await gatedFixture(held)
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [waiting] = await children(f.opened)
    await until(async () => f.holding.has(waiting.conversationId))
    await call(f.opened, {
      action: 'start',
      agent: 'scout',
      task: 'other answer',
      background: true,
    })
    await until(async () => held.entered)
    const pending = await startCall(f.opened, { action: 'wait', id: waiting.conversationId })
    held.release()
    await pending.wait(context)
    expect(await latestResult(f.opened)).toMatchObject({
      details: { yielded: true, conversationId: waiting.conversationId },
    })
    expect(
      (await f.opened.harness.snapshot(LiveDoc, waiting.conversationId, context))?.run,
    ).toBeDefined()
    expect(await reports(f.opened)).toHaveLength(1)
    expect(JSON.stringify(await reports(f.opened))).toContain('Child: other answer')
    f.childGate.release()
    await until(async () => (await reports(f.opened)).length === 2)
    await f.opened.root.waitForIdle(context)
    expect(await reports(f.opened)).toHaveLength(2)
  })
  async function slowAndAnswered(
    f: Awaited<ReturnType<typeof gatedFixture>>,
    held: { entered: boolean },
  ) {
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [slow] = await children(f.opened)
    await until(async () => f.holding.has(slow.conversationId))
    await call(f.opened, {
      action: 'start',
      agent: 'scout',
      task: 'listed answer',
      background: true,
    })
    const answered = (await children(f.opened))[1]
    await until(async () => held.entered)
    await until(async () =>
      Object.values(
        (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!.actions,
      ).some(
        (action) => action.conversationId === answered.conversationId && action.status === 'done',
      ),
    )
    return [slow.conversationId, answered.conversationId]
  }
  const waiting = (opened: OpenHost) =>
    until(
      async () =>
        (await opened.harness.snapshot(LiveDoc, opened.root.id, context))?.tools?.some(
          (slot) => slot.details !== undefined,
        ) === true,
    )
  it.each([false, true])(
    'waits on ids until every listed child answers, and none of them reports (restart: %s)',
    async (restart) => {
      const held = { ...gate(), entered: false }
      const f = await gatedFixture(held)
      const ids = await slowAndAnswered(f, held)
      await startCall(f.opened, { action: 'wait', ids })
      await waiting(f.opened)
      let opened = f.opened
      if (restart) {
        await f.opened.close()
        hosts.splice(hosts.indexOf(f.opened), 1)
        opened = await f.reopen()
      }
      held.release()
      await until(
        async () =>
          (await opened.harness.snapshot(InboxDoc, opened.root.id, context))?.items.length === 1,
      )
      f.childGate.release()
      await opened.root.waitForIdle(context)
      const results = (await opened.root.context(context)).entries.filter(
        (entry) => entry.kind === 'pi.tool-result',
      )
      expect(results.at(-1)?.model?.[0]).toMatchObject({
        content: [
          {
            type: 'text',
            text: `[subagent ${ids[0]} (scout) answered] Returned model: faux/faux-1\nResult: released\n\n[subagent ${ids[1]} (scout) answered] Returned model: faux/faux-1\nChild: listed answer`,
          },
        ],
        details: { conversationIds: ids },
      })
      expect(results.at(-1)?.model?.[0]).not.toMatchObject({ details: { yielded: true } })
      expect(await reports(opened)).toHaveLength(0)
      expect((await opened.harness.snapshot(InboxDoc, opened.root.id, context))?.items).toEqual([])
    },
  )
  it('waits again for a listed child that starts another run before its sibling finishes', async () => {
    const held = { ...gate(), entered: false }
    const f = await gatedFixture(held)
    const [slow, answered] = await slowAndAnswered(f, held)
    await startCall(f.opened, { action: 'wait', ids: [slow, answered] })
    await waiting(f.opened)
    const again = gate()
    f.gates.set(answered, again)
    await (await f.opened.harness.conversation(answered, context))!.submit(
      { type: 'input', content: 'WORK' },
      context,
    )
    await until(async () => f.holding.has(answered))
    held.release()
    f.childGate.release()
    await until(
      async () =>
        (await f.opened.harness.snapshot(InboxDoc, f.opened.root.id, context))?.items.some(
          (item) => item.mode === 'steer' && (item.entry?.data as { from?: number })?.from === slow,
        ) === true,
    )
    again.release()
    await f.opened.root.waitForIdle(context)
    expect(await latestResult(f.opened)).toMatchObject({
      content: [
        {
          type: 'text',
          text: `[subagent ${slow} (scout) answered] Returned model: faux/faux-1\nResult: released\n\n[subagent ${answered} (scout) answered] Returned model: faux/faux-1\nResult: released`,
        },
      ],
    })
    expect(await reports(f.opened)).toHaveLength(0)
  })
  it('calls a listed child stopped in the middle of a tool turn unanswered, not answered', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'WORK', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    await (await f.opened.harness.conversation(child.conversationId, context))!.abort(context)
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.harness.waitForIdle(context)
    expect((await call(f.opened, { action: 'wait', ids: [child.conversationId] })).text).toBe(
      `Subagent ${child.conversationId} ended its turn without an answer. Message it to continue.`,
    )
  })
  it('yields a wait on ids to a child outside the list, keeping the answers already in', async () => {
    const held = { ...gate(), entered: false }
    const f = await gatedFixture(held)
    const [slow, answered] = await slowAndAnswered(f, held)
    await call(f.opened, {
      action: 'start',
      agent: 'scout',
      task: 'other answer',
      background: true,
    })
    const other = (await children(f.opened))[2].conversationId
    const pending = await startCall(f.opened, { action: 'wait', ids: [slow, answered] })
    await waiting(f.opened)
    held.release()
    await pending.wait(context)
    const view = await f.opened.root.context(context)
    const result = view.entries.filter((entry) => entry.kind === 'pi.tool-result').at(-1)!
      .model?.[0]
    expect(result).toMatchObject({
      details: { conversationIds: [slow, answered], yielded: true },
    })
    const text = JSON.stringify(result)
    expect(text).toContain(`Wait yielded for subagents ${slow}; work continues.`)
    expect(text).toContain(
      `[subagent ${answered} (scout) answered] Returned model: faux/faux-1\\nChild: listed answer`,
    )
    expect((await reports(f.opened)).map((report) => report.data.sender)).toEqual([other])
    f.childGate.release()
    await until(async () => (await reports(f.opened)).length === 2)
    await f.opened.root.waitForIdle(context)
    expect((await reports(f.opened)).map((report) => report.data.sender)).toEqual([other, slow])
  })
  it('stops a pending Reporter before delivery and leaves the child reusable', async () => {
    const held = { ...gate(), entered: false, phase: 'deliver' }
    const f = await fixture(undefined, undefined, held)
    await call(f.opened, {
      action: 'start',
      agent: 'scout',
      task: 'contradicting work',
      background: true,
    })
    await until(async () => held.entered)
    const [child] = await children(f.opened)
    const state = (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!
    const action = Object.values(state.actions)[0]
    expect(
      (await f.opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run,
    ).toBeUndefined()
    expect((await call(f.opened, { action: 'stop', id: child.conversationId })).text).toBe(
      `Stopped ${child.conversationId}.`,
    )
    held.release()
    await f.opened.harness.waitForTask(action.reporter, context)
    const view = await (await f.opened.harness.conversation(
      child.conversationId,
      context,
    ))!.context(context)
    expect(view.entries.filter((entry) => entry.model?.[0]?.role === 'user')).toHaveLength(0)
    expect(await reports(f.opened)).toHaveLength(0)
    await call(f.opened, { action: 'message', id: child.conversationId, text: 'fresh reuse' })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.root.waitForIdle(context)
    expect(JSON.stringify(await reports(f.opened))).toContain('Child: fresh reuse')
    expect(JSON.stringify(await reports(f.opened))).not.toContain('contradicting work')
    expect(f.errors).toEqual([])
  })
  it('withdraws captured queued Reporter inputs as well as stopping the current run', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    await call(f.opened, { action: 'message', id: child.conversationId, text: 'never execute' })
    const state = (await f.opened.harness.snapshot(Subagents, f.opened.root.id, context))!
    const action = Object.values(state.actions).at(-1)!
    await until(
      async () =>
        (
          await f.opened.harness.commit(
            (tx) => tx.submissionByRequest(child.conversationId, `subagent:${action.reporter}`),
            context,
          )
        )?.status === 'queued',
    )
    await call(f.opened, { action: 'stop', id: child.conversationId })
    expect(
      (await f.opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run,
    ).toBeUndefined()
    f.childGate.release()
    await f.opened.root.waitForIdle(context)
    const view = await (await f.opened.harness.conversation(
      child.conversationId,
      context,
    ))!.context(context)
    expect(view.entries.filter((entry) => entry.model?.[0]?.role === 'user')).toHaveLength(1)
    expect(await reports(f.opened)).toHaveLength(0)
    await call(f.opened, { action: 'message', id: child.conversationId, text: 'fresh reuse' })
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.root.waitForIdle(context)
    expect(JSON.stringify(await reports(f.opened))).not.toContain('never execute')
    expect(f.errors).toEqual([])
  })
  it('replays captured stop identities without stopping a newer child run', async () => {
    const f = await gatedFixture()
    await call(f.opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
    const [child] = await children(f.opened)
    await until(async () => f.holding.has(child.conversationId))
    const stopGate = stopCaptureGate(f)
    await startCall(f.opened, { action: 'stop', id: child.conversationId })
    await until(async () => stopGate.entered)
    const handle = (await f.opened.harness.conversation(child.conversationId, context))!
    await handle.abort(context)
    const newer = await handle.submit(
      { type: 'input', content: 'HOLD', requestId: 'later-reuse' },
      context,
    )
    await until(
      async () =>
        (await f.opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run !==
        undefined,
    )
    const run = (await f.opened.harness.snapshot(LiveDoc, child.conversationId, context))!.run!
      .taskId
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    stopGate.enabled = false
    const resumed = await f.reopen()
    await resumed.root.waitForIdle(context)
    expect(await latestResult(resumed)).toMatchObject({
      content: [{ type: 'text', text: `Stopped ${child.conversationId}.` }],
    })
    expect(
      (await resumed.harness.snapshot(LiveDoc, child.conversationId, context))?.run?.taskId,
    ).toBe(run)
    const submission = (await resumed.harness.submission(newer.id, context))!
    expect(await submission.status(context)).toMatchObject({ status: 'placed' })
    f.childGate.release()
    expect(await submission.wait(context)).toMatchObject({ status: 'done' })
    // The parent's stop takes over the person's Stop of the run it captured; the newer run's answer reports once.
    await until(async () => (await reports(resumed)).length === 1)
    await resumed.harness.waitForIdle(context)
    expect((await reports(resumed)).map((report) => report.data)).toMatchObject([
      { failed: false, body: expect.stringContaining('Result: released') },
    ])
    expect(f.errors).toEqual([])
  })

  it('keeps a foreground child running when the parent is stopped', async () => {
    const f = await gatedFixture()
    await startCall(f.opened, { action: 'start', agent: 'scout', task: 'HOLD' })
    await until(async () => f.holding.size === 1)
    const [child] = await children(f.opened)
    await f.opened.root.abort(context)
    expect(
      (await f.opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run,
    ).toBeDefined()
    f.childGate.release()
    await until(async () => (await reports(f.opened)).length === 1)
    await f.opened.root.waitForIdle(context)
    expect(await reports(f.opened)).toHaveLength(1)
  })
  it('releases parallel waits on a steer and preserves every child answer across restart', async () => {
    const f = await gatedFixture()
    await f.opened.root.submit(
      {
        type: 'input',
        content: `CODE text(await Promise.all([1,2].map(() => tools.subagent({action:'start',agent:'scout',task:'HOLD'}))));`,
      },
      context,
    )
    await until(async () => (await children(f.opened)).length === 2 && f.holding.size === 2)
    await (
      await f.opened.root.submit(
        { type: 'input', content: 'parallel steer', whenBusy: 'steer' },
        context,
      )
    ).wait(context)
    expect(await latestResult(f.opened)).toMatchObject({ role: 'toolResult', toolName: 'codemode' })
    const agents = await children(f.opened)
    for (const agent of agents)
      expect(
        (await f.opened.harness.snapshot(LiveDoc, agent.conversationId, context))?.run,
      ).toBeDefined()
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    expect((await children(resumed)).map((child) => child.conversationId)).toEqual(
      agents.map((child) => child.conversationId),
    )
    f.childGate.release()
    await until(async () => (await reports(resumed)).length === 2)
    await resumed.harness.waitForIdle(context)
    expect(await reports(resumed)).toHaveLength(2)
  })

  it('lets the parent message and explicitly stop a foreground child after yielding', async () => {
    const f = await gatedFixture()
    await startCall(f.opened, { action: 'start', agent: 'scout', task: 'HOLD' })
    await until(async () => f.holding.size === 1)
    await (
      await f.opened.root.submit(
        { type: 'input', content: 'change task', whenBusy: 'steer' },
        context,
      )
    ).wait(context)
    const [child] = await children(f.opened)
    const message = await startCall(f.opened, {
      action: 'message',
      id: child.conversationId,
      text: 'replacement',
      steer: true,
    })
    await (
      await f.opened.root.submit(
        { type: 'input', content: 'stop instead', whenBusy: 'steer' },
        context,
      )
    ).wait(context)
    await message.wait(context)
    expect(await latestResult(f.opened)).toMatchObject({
      details: { conversationId: child.conversationId, yielded: true },
    })
    await call(f.opened, { action: 'stop', id: child.conversationId })
    expect(
      (await f.opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run,
    ).toBeUndefined()
    f.childGate.release()
    await f.opened.harness.waitForIdle(context)
    expect(await reports(f.opened)).toHaveLength(0)
    expect(
      (await call(f.opened, { action: 'message', id: child.conversationId, text: 'reuse' })).text,
    ).toBe('Returned model: faux/faux-1\nChild: reuse')
    expect(await reports(f.opened)).toHaveLength(0)
  })

  it('keeps a completed nested answer durable when the enclosing script fails', async () => {
    const f = await fixture()
    await (
      await f.opened.root.submit(
        {
          type: 'input',
          content: `CODE await tools.subagent({action:'start',agent:'scout',task:'keep this answer'}); throw new Error('sibling wait yielded');`,
        },
        context,
      )
    ).wait(context)
    await f.opened.harness.waitForIdle(context)
    const delivered = await reports(f.opened)
    expect(delivered).toHaveLength(1)
    expect(JSON.stringify(delivered)).toContain('Child: keep this answer')
  })
  it('forks before the calling assistant, keeps child configuration and starts with empty agents', async () => {
    const requests: Parameters<FauxResponseFactory>[0][] = []
    const { opened } = await fixture(undefined, (transcript) => requests.push(transcript))
    await opened.harness.commit(async (tx) => {
      Object.assign(await tx.doc(UiState, opened.root.id), {
        'subagents.selected': opened.root.id,
      })
    }, context)
    await (
      await opened.root.submit(
        { type: 'input', content: 'Remember the parent secret: violet' },
        context,
      )
    ).wait(context)
    await call(opened, { action: 'start', agent: 'scout', task: 'older child' })
    const result = await call(opened, {
      action: 'start',
      agent: 'scout',
      task: 'fork task',
      fork: true,
    })
    expect(result.text).toContain('Child: fork task')
    const request = requests.find((candidate) =>
      candidate.messages.some(
        (message) => message.role === 'user' && message.content === 'fork task',
      ),
    )!
    expect(request).toBeDefined()
    expect(JSON.stringify(request.messages)).toContain('Remember the parent secret: violet')
    expect(request.messages.findLast((message) => message.role !== 'system')).toMatchObject({
      role: 'user',
      content: 'fork task',
    })
    expect(
      request.messages.some(
        (message) =>
          message.role === 'assistant' &&
          Array.isArray(message.content) &&
          message.content.some(
            (part) =>
              part.type === 'toolCall' &&
              part.name === 'subagent' &&
              (part.arguments as { fork?: boolean }).fork === true,
          ),
      ),
    ).toBe(false)
    const childId = (await children(opened)).at(-1)!.conversationId
    const child = (await opened.harness.conversation(childId, context))!
    const agent = await child.agent(context)
    expect(agent.instructions).toBe('Original instructions')
    expect(agent.extensions.map((extension) => extension.name)).not.toContain('subagents')
    expect(agent.tools.map((tool) => tool.name).toSorted()).toEqual(['bash', 'read'])
    expect(await opened.harness.snapshot(Subagents, childId, context)).toBeUndefined()
    expect(await opened.harness.snapshot(UiState, childId, context)).toBeUndefined()
    expect(await opened.harness.snapshot(Metadata, childId, context)).toMatchObject({
      label: 'scout',
      title: 'fork task',
    })
    // A nested call's task has no assistant entry of its own; the fork point is its model-issued ancestor's.
    await (
      await opened.root.submit(
        {
          type: 'input',
          content: `CODE text(await tools.subagent({action:'start',agent:'scout',task:'nested fork',fork:true}));`,
        },
        context,
      )
    ).wait(context)
    expect(JSON.stringify((await opened.root.context(context)).entries)).toContain(
      'Child: nested fork',
    )
    const nested = requests.find((candidate) =>
      candidate.messages.some(
        (message) => message.role === 'user' && message.content === 'nested fork',
      ),
    )!
    expect(JSON.stringify(nested.messages)).toContain('Remember the parent secret: violet')
  })
  it('starts a script’s subagents in the background and refuses a wait inside a script', async () => {
    const { opened } = await fixture()
    await (
      await opened.root.submit(
        {
          type: 'input',
          content: `CODE const started = await tools.subagent({action:'start',agent:'scout',task:'look'}); try { await tools.subagent({action:'wait',id:JSON.parse(await tools.subagent({action:'list'}))[0].conversationId}); } catch (error) { text(started + ' ' + error.message); }`,
        },
        context,
      )
    ).wait(context)
    const [child] = await children(opened)
    expect(child.background).toBe(true)
    expect(await latestResult(opened)).toMatchObject({
      toolName: 'codemode',
      content: expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('wait at top level') }),
      ]),
    })
    await until(async () => (await reports(opened)).length === 1)
  })
  it('keeps nested parallel starts distinct and delivers a subsequent nested message', async () => {
    const { opened } = await fixture()
    await (
      await opened.root.submit(
        {
          type: 'input',
          content: `CODE const results = await Promise.all(['first','second'].map(task => tools.subagent({action:'start',agent:'scout',task}))); text(results);`,
        },
        context,
      )
    ).wait(context)
    const agents = await children(opened)
    expect(agents).toHaveLength(2)
    expect(new Set(agents.map((agent) => agent.conversationId)).size).toBe(2)
    let view = await opened.root.context(context)
    expect(JSON.stringify(view.entries)).toContain('Child: first')
    expect(JSON.stringify(view.entries)).toContain('Child: second')
    await (
      await opened.root.submit(
        {
          type: 'input',
          content: `CODE const child = await tools.subagent({action:'start',agent:'scout',task:'third'}); text(await tools.subagent({action:'message',id:JSON.parse(await tools.subagent({action:'list'})).at(-1).conversationId,text:'follow-up'}));`,
        },
        context,
      )
    ).wait(context)
    view = await opened.root.context(context)
    expect(JSON.stringify(view.entries)).toContain('Child: follow-up')
  })
  it('extends an earlier definition with an addTools overlay and refuses a tools list', async () => {
    const repo = await directory(),
      home = await directory(),
      cwd = await directory()
    await mkdir(join(repo, 'agents'))
    await mkdir(join(home, '.ultimate/agents'), { recursive: true })
    await mkdir(join(cwd, '.ultimate/agents'), { recursive: true })
    const modelRuntime = await ModelRuntime.create()
    await writeFile(join(repo, 'agents/scout.md'), definition())
    await writeFile(
      join(repo, 'agents/open.md'),
      definition().replace('name: scout', 'name: open').replace('tools: [read, bash]\n', ''),
    )
    await writeFile(
      join(home, '.ultimate/agents/scout.md'),
      '---\nname: scout\naddTools: [write, read]\n---\n',
    )
    await writeFile(
      join(cwd, '.ultimate/agents/scout.md'),
      '---\nname: scout\naddTools: [laravel]\n---\n\nUse laravel for the database.\n',
    )
    await writeFile(
      join(cwd, '.ultimate/agents/open.md'),
      '---\nname: open\naddTools: [laravel]\n---\n',
    )
    for (const [name, text] of [
      ['listed', '---\nname: scout\naddTools: [x]\ntools: [read]\n---\n'],
      ['unknown', '---\nname: scout\naddTools: []\ncolour: red\n---\n'],
      ['orphan', '---\nname: nobody\naddTools: [x]\n---\n'],
    ])
      await writeFile(join(cwd, `.ultimate/agents/${name}.md`), text)
    new ProjectTrustStore(join(home, '.ultimate')).set(cwd, true)
    const found = await discoverAgents(repo, cwd, home, modelRuntime)
    const scout = found.definitions.find((agent) => agent.name === 'scout')!
    expect(scout).toMatchObject({
      source: 'builtin',
      path: join(repo, 'agents/scout.md'),
      tools: ['read', 'bash', 'write', 'laravel'],
      instructions: `Original instructions\n\n## Project additions\n\nUse laravel for the database.`,
      overlays: [join(home, '.ultimate/agents/scout.md'), join(cwd, '.ultimate/agents/scout.md')],
    })
    // A definition that inherits every tool stays without a list.
    expect(found.definitions.find((agent) => agent.name === 'open')?.tools).toBeUndefined()
    expect(Object.fromEntries(found.errors.map((file) => [file.name, file.error]))).toEqual({
      listed: expect.stringContaining('adds tools with addTools, not tools'),
      unknown: expect.stringContaining('Unknown field: colour'),
      orphan: expect.stringContaining('needs an earlier definition named nobody'),
    })
    expect(found.replaced).toEqual([])
  })
  it('lets an overlay override settings such as model and thinking', async () => {
    const repo = await directory(),
      home = await directory(),
      cwd = await directory()
    await mkdir(join(repo, 'agents'))
    await mkdir(join(cwd, '.ultimate/agents'), { recursive: true })
    const modelRuntime = await ModelRuntime.create()
    await writeFile(join(repo, 'agents/scout.md'), definition())
    // An empty addTools marks a settings-only overlay.
    await writeFile(
      join(cwd, '.ultimate/agents/scout.md'),
      '---\nname: scout\nmodel: anthropic/claude-opus-4-8\nthinking: high\nfast: true\ndescription: Our scout\naddTools: []\n---\n',
    )
    new ProjectTrustStore(join(home, '.ultimate')).set(cwd, true)
    const found = await discoverAgents(repo, cwd, home, modelRuntime)
    expect(found.definitions.find((agent) => agent.name === 'scout')).toMatchObject({
      source: 'builtin',
      description: 'Our scout',
      model: { provider: 'anthropic', modelId: 'claude-opus-4-8' },
      thinking: 'high',
      fast: true,
      tools: ['read', 'bash'],
      instructions: 'Original instructions',
    })
    expect(found.errors).toEqual([])
    expect(found.replaced).toEqual([])
  })

  it('discovers model and thinking settings and reports unknown models', async () => {
    const repo = await directory(),
      home = await directory(),
      cwd = await directory()
    await mkdir(join(repo, 'agents'))
    const modelRuntime = await ModelRuntime.create()
    for (const [name, model, thinking] of [
      ['exact', 'anthropic/claude-opus-4-8', ''],
      ['suffix', 'anthropic/claude-opus-4-8:high', ''],
      ['explicit', 'anthropic/claude-opus-4-8:high', 'thinking: low\n'],
      ['unknown', 'anthropic/ultimate-nonexistent-model', ''],
      ['missing', 'ultimate-nonexistent-model', ''],
    ])
      await writeFile(
        join(repo, `agents/${name}.md`),
        definition(name)
          .replace('name: scout', `name: ${name}`)
          .replace('tools: [read, bash]', `model: ${model}\n${thinking}`),
      )
    new ProjectTrustStore(join(home, '.ultimate')).set(cwd, true)
    const found = await discoverAgents(repo, cwd, home, modelRuntime)
    expect(found.definitions.find((agent) => agent.name === 'exact')?.model).toEqual({
      provider: 'anthropic',
      modelId: 'claude-opus-4-8',
    })
    expect(found.definitions.find((agent) => agent.name === 'suffix')?.thinking).toBe('high')
    expect(found.definitions.find((agent) => agent.name === 'explicit')?.thinking).toBe('low')
    expect(found.errors.find((file) => file.name === 'unknown')?.error).toContain(
      'model: Model "ultimate-nonexistent-model" not found for provider "anthropic". Using custom model id.',
    )
    expect(found.errors.find((file) => file.name === 'missing')?.error).toContain(
      'model: Model "ultimate-nonexistent-model" not found.',
    )
  })
  it('saves a definition as a project override that start uses, writes nothing when invalid, and deletes it', async () => {
    const { prepared, resource, opened, ultimateRoot, userHome } = await fixture()
    const ctx = {
      host: {
        ...prepared,
        harness: () => opened.harness,
        resource,
      },
    } as unknown as ActionContext
    const project = join(prepared.projectRoot, '.ultimate/agents')
    const override = {
      name: 'scout',
      scope: 'project',
      frontmatter: {
        description: 'Project scout: reads only',
        tools: ['read'],
        denyTools: ['instance'],
        thinking: 'high',
        resident: true,
      },
      instructions: '# Project\n\nRead the code.\n',
    }
    await expect(actions.saveDefinition(override, ctx)).rejects.toThrow(
      "Choose this project's local setup",
    )
    expect(await actions.definitions(null, ctx)).toMatchObject({ projectSetup: 'undecided' })
    new ProjectTrustStore(join(userHome, '.ultimate')).set(prepared.projectRoot, true)
    const listed = await actions.definitions(null, ctx)
    expect(listed).toMatchObject({
      projectSetup: 'trusted',
      scopes: { user: join(userHome, '.ultimate/agents'), project },
      definitions: [{ name: 'scout', source: 'builtin' }],
    })
    expect(listed.main.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['read', 'bash', 'codemode']),
    )
    expect(listed.main.tools.map((tool) => tool.name)).toContain('subagent')
    const builtin = await readFile(join(ultimateRoot, 'agents/scout.md'), 'utf8')
    await actions.saveDefinition(override, ctx)
    const raw = await readFile(join(project, 'scout.md'), 'utf8')
    expect(raw).toBe(
      '---\nname: scout\ndescription: "Project scout: reads only"\nthinking: high\ntools: [read]\ndenyTools: [instance]\nresident: true\n---\n\n# Project\n\nRead the code.\n',
    )
    expect(await readFile(join(ultimateRoot, 'agents/scout.md'), 'utf8')).toBe(builtin)
    const found = await discoverAgents(
      ultimateRoot,
      prepared.projectRoot,
      userHome,
      prepared.modelRuntime,
    )
    expect(found.definitions.find((agent) => agent.name === 'scout')).toMatchObject({
      source: 'project',
      description: 'Project scout: reads only',
      resident: true,
      tools: ['read'],
      denyTools: ['instance'],
      thinking: 'high',
      instructions: '# Project\n\nRead the code.',
    })
    expect(await actions.definition({ name: 'scout' }, ctx)).toMatchObject({
      source: 'project',
      path: join(project, 'scout.md'),
      raw,
      files: ['builtin', 'project'],
      definition: { instructions: '# Project\n\nRead the code.' },
    })
    await call(opened, { action: 'start', agent: 'scout', task: 'facts' })
    const child = (await children(opened)).at(-1)!
    const agent = await (await opened.harness.conversation(child.conversationId, context))!.agent(
      context,
    )
    expect(agent.tools.map((tool) => tool.name)).toEqual(['read'])
    expect(agent.instructions).toBe('# Project\n\nRead the code.')
    for (const [change, error] of [
      [{ frontmatter: { ...override.frontmatter, description: ' ' } }, 'description is required'],
      [{ frontmatter: { ...override.frontmatter, thinking: 'loud' } }, 'thinking must be one of'],
      [{ frontmatter: { ...override.frontmatter, resident: 'yes' } }, 'resident must be a boolean'],
      [{ frontmatter: { ...override.frontmatter, model: 'anthropic/nonexistent' } }, 'model:'],
      [{ instructions: ' ' }, 'Instructions are required'],
      [{ name: '../scout' }, 'name must be a nonempty identifier'],
      [{ create: true }, 'A definition named scout exists already'],
      [{ scope: 'builtin' }, 'scope must be user or project'],
    ] as const)
      await expect(actions.saveDefinition({ ...override, ...change }, ctx)).rejects.toThrow(error)
    expect(await readFile(join(project, 'scout.md'), 'utf8')).toBe(raw)
    expect(await readdir(project)).toEqual(['scout.md'])
    await actions.saveDefinition(
      {
        name: 'builder',
        scope: 'user',
        create: true,
        frontmatter: { description: 'Builds', isolate: 'worktree' },
        instructions: 'Build it',
      },
      ctx,
    )
    expect(await actions.definition({ name: 'builder' }, ctx)).toMatchObject({
      source: 'user',
      files: ['user'],
      definition: { isolate: 'worktree', instructions: 'Build it' },
    })
    await writeFile(join(project, 'builder.md'), 'broken')
    expect(await actions.definition({ name: 'builder' }, ctx)).toMatchObject({
      source: 'user',
      files: ['user', 'project'],
      invalid: { source: 'project', error: expect.stringContaining('frontmatter') },
    })
    await actions.deleteDefinition({ name: 'scout', scope: 'project' }, ctx)
    expect(await actions.definition({ name: 'scout' }, ctx)).toMatchObject({
      source: 'builtin',
      files: ['builtin'],
    })
    await expect(
      actions.deleteDefinition({ name: 'scout', scope: 'project' }, ctx),
    ).rejects.toThrow('No project definition named scout')
    await expect(
      actions.deleteDefinition({ name: 'scout', scope: 'builtin' }, ctx),
    ).rejects.toThrow('scope must be user or project')
  })
  it('saves only overlay changes and denies a removed inherited tool', async () => {
    const { prepared, resource, opened, userHome, ultimateRoot } = await fixture()
    const ctx = {
      host: {
        ...prepared,
        harness: () => opened.harness,
        resource,
      },
    } as unknown as ActionContext
    const overlay = join(userHome, '.ultimate/agents/scout.md')
    await mkdir(join(userHome, '.ultimate/agents'), { recursive: true })
    await writeFile(overlay, '---\nname: scout\naddTools: [write]\n---\nMore.\n')
    const save = (frontmatter: Record<string, unknown>, instructions: string) =>
      actions.saveDefinition(
        {
          name: 'scout',
          scope: 'user',
          frontmatter: { description: 'Search', resident: false, ...frontmatter },
          instructions,
        },
        ctx,
      )
    await save(
      { model: 'faux/faux-1', tools: ['read', 'bash', 'write', 'edit'] },
      'Original instructions\n\n## User additions\n\nMore.\nEven more.',
    )
    expect(await readFile(overlay, 'utf8')).toBe(
      '---\nname: scout\naddTools: [write, edit]\nmodel: faux/faux-1\n---\n\nMore.\nEven more.\n',
    )
    expect(await readFile(join(ultimateRoot, 'agents/scout.md'), 'utf8')).toBe(definition())
    expect(await actions.definition({ name: 'scout' }, ctx)).toMatchObject({
      source: 'builtin',
      definition: {
        tools: ['read', 'bash', 'write', 'edit'],
        model: { provider: 'faux', modelId: 'faux-1' },
        instructions: 'Original instructions\n\n## User additions\n\nMore.\nEven more.',
        overlays: [overlay],
      },
    })
    const denied = '---\nname: scout\naddTools: [write]\ndenyTools: [bash]\n---\n'
    await save({ tools: ['read', 'write'] }, 'Original instructions')
    expect(await readFile(overlay, 'utf8')).toBe(denied)
    expect(await actions.definition({ name: 'scout' }, ctx)).toMatchObject({
      definition: { tools: ['read', 'bash', 'write'], denyTools: ['bash'] },
    })
    await call(opened, { action: 'start', agent: 'scout', task: 'facts' })
    const child = (await children(opened)).at(-1)!
    const started = await (await opened.harness.conversation(child.conversationId, context))!.agent(
      context,
    )
    const toolNames = started.tools.map((tool) => tool.name)
    expect(toolNames).toContain('read')
    expect(toolNames).not.toContain('bash')
    await expect(save({ tools: ['read', 'bash'] }, 'Rewritten')).rejects.toThrow(
      'An overlay cannot change the instructions it starts with',
    )
    expect(await readFile(overlay, 'utf8')).toBe(denied)
    await save({ tools: ['read', 'bash', 'write', 'edit'] }, 'Original instructions')
    expect(await readFile(overlay, 'utf8')).toBe('---\nname: scout\naddTools: [write, edit]\n---\n')
    expect((await actions.definition({ name: 'scout' }, ctx)).definition?.denyTools).toBeUndefined()
    expect(await readFile(join(ultimateRoot, 'agents/scout.md'), 'utf8')).toBe(definition())
  })
  it('keeps headings in project instructions added over a user overlay', async () => {
    const { prepared, resource, opened, userHome } = await fixture()
    const ctx = {
      host: {
        ...prepared,
        harness: () => opened.harness,
        resource,
      },
    } as unknown as ActionContext
    new ProjectTrustStore(join(userHome, '.ultimate')).set(prepared.projectRoot, true)
    const userDir = join(userHome, '.ultimate/agents')
    await mkdir(userDir, { recursive: true })
    const userFile = join(userDir, 'scout.md')
    const user = '---\nname: scout\naddTools: []\n---\n\nUser note.\n'
    await writeFile(userFile, user)
    const show = async () => (await actions.definition({ name: 'scout' }, ctx)).definition!
    const save = (instructions: string) =>
      actions.saveDefinition(
        {
          name: 'scout',
          scope: 'project',
          frontmatter: { description: 'Search', tools: ['read', 'bash'] },
          instructions,
        },
        ctx,
      )
    const inherited = (await show()).instructions
    const additions = '## Project additions checklist\n\nProject note.'
    await save(`${inherited}\n\n${additions}`)
    const projectFile = join(prepared.projectRoot, '.ultimate/agents/scout.md')
    const written = `---\nname: scout\naddTools: []\n---\n\n${additions}\n`
    expect(await readFile(projectFile, 'utf8')).toBe(written)
    const reopened = (await show()).instructions
    expect(reopened).toBe(`${inherited}\n\n## Project additions\n\n${additions}`)
    await save(reopened)
    await expect(save(reopened.replace('User note.', 'Changed.'))).rejects.toThrow(
      'An overlay cannot change the instructions it starts with',
    )
    expect(await readFile(projectFile, 'utf8')).toBe(written)
    expect(await readFile(userFile, 'utf8')).toBe(user)
  })
  it('keeps a lower layer denial and its own denial when an overlay is saved without a tool change', async () => {
    const { prepared, resource, opened, userHome, ultimateRoot } = await fixture()
    const ctx = {
      host: {
        ...prepared,
        harness: () => opened.harness,
        resource,
      },
    } as unknown as ActionContext
    const base =
      '---\nname: helper\ndescription: Helps\ntools: [read, bash]\ndenyTools: [bash]\n---\nHelp.\n'
    await writeFile(join(ultimateRoot, 'agents/helper.md'), base)
    const overlay = join(userHome, '.ultimate/agents/helper.md')
    await mkdir(join(userHome, '.ultimate/agents'), { recursive: true })
    await writeFile(overlay, '---\nname: helper\naddTools: []\ndenyTools: [instance]\n---\n')
    const save = (frontmatter: Record<string, unknown>) =>
      actions.saveDefinition(
        {
          name: 'helper',
          scope: 'user',
          frontmatter: { resident: false, ...frontmatter },
          instructions: 'Help.',
        },
        ctx,
      )
    await save({
      description: 'Helps more',
      tools: ['read'],
      denyTools: ['instance', 'bash'],
    })
    expect(await readFile(overlay, 'utf8')).toBe(
      '---\nname: helper\naddTools: []\ndescription: Helps more\ndenyTools: [instance]\n---\n',
    )
    expect(await readFile(join(ultimateRoot, 'agents/helper.md'), 'utf8')).toBe(base)
    expect(await actions.definition({ name: 'helper' }, ctx)).toMatchObject({
      definition: {
        description: 'Helps more',
        tools: ['read', 'bash'],
        denyTools: ['bash', 'instance'],
      },
    })
    await save({
      description: 'Helps more',
      tools: ['read', 'bash', 'instance'],
      denyTools: ['instance', 'bash'],
    })
    expect(await readFile(overlay, 'utf8')).toBe(
      '---\nname: helper\naddTools: []\ndescription: Helps more\ndenyTools: [instance]\n---\n',
    )
    expect(await actions.definition({ name: 'helper' }, ctx)).toMatchObject({
      definition: { denyTools: ['bash', 'instance'] },
    })
    await expect(
      save({ description: 'Helps more', tools: ['read', 'bash'], denyTools: ['instance'] }),
    ).rejects.toThrow('An overlay cannot allow bash again')
  })
  it('keeps the tools an overlay adds to a base that inherits every tool when its form is saved', async () => {
    const { prepared, resource, opened, userHome, ultimateRoot } = await fixture()
    const ctx = {
      host: {
        ...prepared,
        harness: () => opened.harness,
        resource,
      },
    } as unknown as ActionContext
    await writeFile(
      join(ultimateRoot, 'agents/helper.md'),
      '---\nname: helper\ndescription: Helps\n---\nHelp.\n',
    )
    const overlay = join(userHome, '.ultimate/agents/helper.md')
    await mkdir(join(userHome, '.ultimate/agents'), { recursive: true })
    await writeFile(overlay, '---\nname: helper\naddTools: [debug]\n---\n')
    // The form shows an inherit-all definition without a tools list, so it sends none.
    await actions.saveDefinition(
      {
        name: 'helper',
        scope: 'user',
        frontmatter: { description: 'Helps more', resident: false },
        instructions: 'Help.',
      },
      ctx,
    )
    expect(await readFile(overlay, 'utf8')).toBe(
      '---\nname: helper\naddTools: [debug]\ndescription: Helps more\n---\n',
    )
    expect(await actions.definition({ name: 'helper' }, ctx)).toMatchObject({
      definition: { description: 'Helps more', addTools: ['debug'] },
    })
  })
  it('saves into the last overlay file a scope already has for the definition', async () => {
    const { prepared, resource, opened, userHome } = await fixture()
    const ctx = {
      host: {
        ...prepared,
        harness: () => opened.harness,
        resource,
      },
    } as unknown as ActionContext
    new ProjectTrustStore(join(userHome, '.ultimate')).set(prepared.projectRoot, true)
    const project = join(prepared.projectRoot, '.ultimate/agents')
    await mkdir(project, { recursive: true })
    const save = (name: string, description: string, instructions: string, tools?: string[]) =>
      actions.saveDefinition(
        {
          name,
          scope: 'project',
          frontmatter: { description, thinking: 'high', resident: false, ...(tools && { tools }) },
          instructions,
        },
        ctx,
      )
    const thinkingOf = async (name: string) =>
      (await actions.definition({ name }, ctx)).definition?.thinking

    const auditor = '---\nname: auditor\ndescription: Audits\n---\nAudit it.\n'
    await writeFile(join(project, 'auditor.md'), auditor)
    await writeFile(
      join(project, 'auditor.team.md'),
      '---\nname: auditor\naddTools: []\nthinking: low\n---\n',
    )
    await save('auditor', 'Audits', 'Audit it.')
    expect(await thinkingOf('auditor')).toBe('high')
    expect(await readFile(join(project, 'auditor.md'), 'utf8')).toBe(auditor)

    const first = '---\nname: scout\naddTools: []\nthinking: low\n---\n'
    await writeFile(join(project, 'scout.md'), first)
    await writeFile(
      join(project, 'scout.team.md'),
      '---\nname: scout\naddTools: []\nthinking: medium\n---\n',
    )
    await save('scout', 'Search', 'Original instructions', ['read', 'bash'])
    expect(await thinkingOf('scout')).toBe('high')
    expect(await readFile(join(project, 'scout.md'), 'utf8')).toBe(first)
  })
  it('foreground returns the answer, exposes child details, inherits the parent and rereads scout on next start', async () => {
    const { opened, ultimateRoot } = await fixture()
    const result = await call(opened, { action: 'start', agent: 'scout', task: 'facts' })
    expect(result.text).toBe('Returned model: faux/faux-1\nChild: facts')
    const [first] = await children(opened)
    expect(result.tool.model?.[0]).toMatchObject({
      details: { conversationId: first.conversationId },
    })
    const record = await opened.harness.commit(
      (tx) => tx.conversation(first.conversationId),
      context,
    )
    expect(record?.owner?.conversationId).toBe(opened.root.id)
    const child = (await opened.harness.conversation(first.conversationId, context))!
    const agent = await child.agent(context)
    expect(agent.tools.map((tool) => tool.name)).toEqual(['read', 'bash'])
    expect(agent.model).toEqual((await opened.root.agent(context)).model)
    expect(agent.instructions).toBe('Original instructions')
    await writeFile(join(ultimateRoot, 'agents/scout.md'), definition('Updated instructions'))
    await call(opened, { action: 'start', agent: 'scout', task: 'more facts' })
    const second = (await children(opened))[1]
    expect(
      (await (await opened.harness.conversation(second.conversationId, context))!.agent(context))
        .instructions,
    ).toBe('Updated instructions')
    expect(await opened.harness.snapshot(Metadata, first.conversationId, context)).toEqual({
      label: 'scout',
      title: 'facts',
    })
    expect(
      (
        await call(opened, {
          action: 'message',
          id: first.conversationId,
          text: 'next',
          steer: true,
        })
      ).text,
    ).toBe('Returned model: faux/faux-1\nChild: next')
    expect((await call(opened, { action: 'wait', id: first.conversationId })).text).toBe(
      'Returned model: faux/faux-1\nChild: next',
    )
    const listed = JSON.parse((await call(opened, { action: 'list' })).text)
    expect(listed).toHaveLength(2)
    expect(listed[0]).toMatchObject({ conversationId: first.conversationId, busy: false })
    // Each start is one event in its creating commit; messaging and waiting start nothing.
    const log = eventHost(() => opened.harness, 'test').eventLog
    expect((await log.recent({ events: [Started] })).map((event) => event.data)).toEqual(
      [second, first].map((started) => ({
        id: started.conversationId,
        agent: 'scout',
        kind: 'child',
        model: 'faux/faux-1',
        thinking: 'off',
        parent: opened.root.id,
      })),
    )
  })
  it('background returns immediately, survives parent abort and restart, and reports exactly once', async () => {
    const f = await gatedFixture()
    const { opened } = f
    const result = await call(opened, {
      action: 'start',
      agent: 'scout',
      task: 'HOLD',
      background: true,
    })
    expect(await children(opened)).toHaveLength(1)
    const [child] = await children(opened)
    expect(result.text).toContain(String(child.conversationId))
    expect(result.tool.model?.[0]).toMatchObject({
      details: { conversationId: child.conversationId, background: true },
    })
    expect((await opened.harness.snapshot(LiveDoc, opened.root.id, context))?.run).toBeUndefined()
    expect(
      (await opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run,
    ).toBeDefined()
    await opened.root.abort(context)
    expect(
      (await opened.harness.snapshot(LiveDoc, child.conversationId, context))?.run,
    ).toBeDefined()
    await opened.close()
    hosts.splice(hosts.indexOf(opened), 1)
    const resumed = await f.reopen()
    f.childGate.release()
    await until(async () => (await reports(resumed)).length === 1)
    await resumed.harness.waitForIdle(context)
    expect(await children(resumed)).toHaveLength(1)
    expect(await reports(resumed)).toHaveLength(1)
    const view = await resumed.root.context(context)
    expect(
      view.entries.some(
        (entry) =>
          entry.model?.[0]?.role === 'assistant' &&
          entry.model[0].content.some(
            (part) => part.type === 'text' && part.text === 'Report received',
          ),
      ),
    ).toBe(true)
    await call(resumed, { action: 'message', id: child.conversationId, text: 'another' })
    await until(async () => (await reports(resumed)).length === 2)
    await resumed.root.waitForIdle(context)
  })
  it('delivers a background answer as a steer while the parent is in a tool round', async () => {
    const { opened, holding, parentGate, childGate } = await gatedFixture()
    try {
      await call(opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
      const [child] = await children(opened)
      await until(async () => holding.has(child.conversationId))
      await opened.root.submit({ type: 'input', content: 'HOLD' }, context)
      await until(async () => holding.has(opened.root.id))
      childGate.release()
      await until(
        async () =>
          (await opened.harness.snapshot(InboxDoc, opened.root.id, context))?.items.some(
            (item) =>
              item.mode !== 'write' &&
              typeof item.content === 'string' &&
              item.content.startsWith('[subagent'),
          ) === true,
      )
      parentGate.release()
      await opened.root.waitForIdle(context)
      expect(await reports(opened)).toHaveLength(1)
    } finally {
      childGate.release()
      parentGate.release()
    }
  })
  it('withdraws a queued background report when wait returns the same answer', async () => {
    const { opened, holding, parentGate, childGate } = await gatedFixture()
    try {
      await call(opened, { action: 'start', agent: 'scout', task: 'HOLD', background: true })
      const [child] = await children(opened)
      await until(async () => holding.has(child.conversationId))
      await opened.root.submit(
        {
          type: 'input',
          content: `HELD CALL ${JSON.stringify({ action: 'wait', id: child.conversationId })}`,
        },
        context,
      )
      await until(async () => holding.has(opened.root.id))
      childGate.release()
      await until(
        async () =>
          (await opened.harness.snapshot(InboxDoc, opened.root.id, context))?.items.length === 1,
      )
      parentGate.release()
      await opened.root.waitForIdle(context)
      const view = await opened.root.context(context)
      const results = view.entries.flatMap((entry) => {
        const message = entry.model?.[0]
        return message?.role === 'toolResult' && message.toolName === 'subagent'
          ? message.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
          : []
      })
      expect(results.at(-1)).toBe('Returned model: faux/faux-1\nResult: released')
      expect(await reports(opened)).toHaveLength(0)
      expect((await opened.harness.snapshot(InboxDoc, opened.root.id, context))?.items).toEqual([])
    } finally {
      childGate.release()
      parentGate.release()
    }
  })
  it('replays an interrupted foreground wait using its existing independent child', async () => {
    const f = await gatedFixture()
    await startCall(f.opened, { action: 'start', agent: 'scout', task: 'HOLD' })
    await until(async () => f.holding.size === 1)
    const [before] = await children(f.opened)
    await f.opened.close()
    hosts.splice(hosts.indexOf(f.opened), 1)
    const resumed = await f.reopen()
    f.childGate.release()
    await resumed.root.waitForIdle(context)
    expect(await children(resumed)).toHaveLength(1)
    expect((await children(resumed))[0].conversationId).toBe(before.conversationId)
    const view = await resumed.root.context(context)
    const results = view.entries.filter((entry) => entry.kind === 'pi.tool-result')
    expect(results).toHaveLength(1)
    expect(results[0].model?.[0]).toMatchObject({
      content: [{ type: 'text', text: 'Returned model: faux/faux-1\nResult: released' }],
      details: { conversationId: before.conversationId },
      isError: false,
    })
  })
})
