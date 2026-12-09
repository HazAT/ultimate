import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { AgentDoc, configure } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { Metadata } from '../../../../server/metadata.ts'
import { PendingWork } from '../../../coding-tools/api.ts'
import { AntigravityResultEntry } from '../../../antigravity/refs.ts'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { json } from 'node:stream/consumers'
import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import { fauxServer, post, sourceCopy, temp, until } from '../../../../test/helpers.ts'
import { Session, Turn } from '../../updates.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
let server: Server
let home: string
let projectRoot: string
let ultimateRoot: string
let entered: string
let cancelled: string

beforeAll(async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
  home = await temp('ultimate-acp-')
  projectRoot = join(home, 'project')
  ultimateRoot = await sourceCopy(home)
  entered = join(home, 'entered')
  cancelled = join(home, 'cancelled')
  await mkdir(join(projectRoot, '.ultimate'), { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['acp', 'antigravity'] } }),
  )
  await mkdir(join(projectRoot, 'work'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: projectRoot })
  git('init', '-q', '-b', 'main')
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'initial',
  )
  await prepareProbe()
  await prepareHold()
  server = await boot()
})
afterAll(async () => {
  await server?.close()
  vi.unstubAllEnvs()
})

const boot = () =>
  fauxServer({ ultimateRoot, projectRoot, home: join(home, 'state'), userHome: home })
async function reopen() {
  await server.close()
  server = await boot()
}

async function newConversation(cwd = projectRoot) {
  return (await post(server, '/api/conversations', { cwd })).data.id as ConversationId
}

async function prepareProbe() {
  const extension = join(projectRoot, '.ultimate/extensions/acp-probe')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(extension, 'server.ts'),
    `
    import { defineExtension, defineTool } from '@earendil-works/pi-durable'
    import { obj, str } from '@earendil-works/pi-schema'
    import { AcpApi } from ${JSON.stringify(resolve('extensions/acp/api.ts'))}

    const echo = defineTool({
      name: 'echo_word',
      description: 'Echo a word',
      parameters: obj({ word: str() }),
      async execute(args, api) {
        return { output: [{ type: 'text', text: 'Echo: ' + args.word + ' from #' + api.conversationId }] }
      },
    })
    export default (host) => {
      host.access.allow({
        origin: 'https://acp.example.ts.net',
        verify: async ({ headers }) => headers['tailscale-user-login'] === 'guest@example.com'
          ? { login: 'guest@example.com' } : undefined,
      })
      return defineExtension({ name: 'acp-probe', tools: [echo] })
    }
    export const actions = {
      async test(_args, { host, conversationId: caller }) {
        const acp = host.need(AcpApi)
        const id = await acp.start({ cwd: host.projectRoot, caller, skipPermissions: true })
        const request = { name: 'echo_word', arguments: { word: 'triangle' } }
        return { id, ...await acp.prompt(id, 'Use Ultimate: ' + JSON.stringify(request), caller) }
      },
    }
  `,
  )
}

async function prepareHold() {
  const extension = join(projectRoot, '.ultimate/extensions/acp-hold')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(extension, 'server.ts'),
    `
    import { writeFileSync } from 'node:fs'
    import { defineExtension, defineTool } from '@earendil-works/pi-durable'
    import { obj } from '@earendil-works/pi-schema'
    import { AcpApi } from ${JSON.stringify(resolve('extensions/acp/api.ts'))}

    const hold = Promise.withResolvers()
    const stop = new AbortController()
    const tool = defineTool({
      name: 'hold_tool',
      description: 'Hold until released',
      parameters: obj({}),
      async execute() {
        writeFileSync(${JSON.stringify(entered)}, 'entered')
        await hold.promise
        return { output: [{ type: 'text', text: 'released' }] }
      },
    })
    export default defineExtension({ name: 'acp-hold', tools: [tool] })
    export const actions = {
      async test(_args, { host, conversationId: caller }) {
        const acp = host.need(AcpApi)
        const id = await acp.start({ cwd: host.projectRoot, caller, skipPermissions: true })
        const request = { name: 'hold_tool', arguments: {} }
        return acp.prompt(id, 'Use Ultimate: ' + JSON.stringify(request), caller, stop.signal)
      },
      async stop() { stop.abort(); return null },
      async release() { hold.resolve(); return null },
    }
  `,
  )
}

it('streams the fake ACP agent, binds approval to the request, and saves output before shutdown or conclusion', async () => {
  const action = (name: string, args: unknown, conversationId?: number) =>
    post(server, `/api/extensions/acp/actions/${name}`, { args, conversationId })
  const started = await action('start', { isolated: true })
  expect(started.status).toBe(200)
  const id = parseConversationId(started.data.result.id)
  const session = () => server.harness.snapshot(Session, id, context)
  const activeTasks = async () =>
    (await server.harness.inspect(context)).tasks.filter(
      ({ record: task }) => task.conversationId === id && !task.background,
    )
  const entries = async () =>
    (await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 20), context)).items
  await until(async () => (await session())?.status === 'idle')
  await until(async () => (await activeTasks()).length === 0)
  const workspace = join(home, 'state', 'worktrees', String(id))
  expect(await server.harness.snapshot(AgentDoc, id, context)).toMatchObject({
    cwd: workspace,
  })
  expect((await server.harness.snapshot(AgentDoc, id, context))?.model).toBeUndefined()
  const conversation = (await server.harness.conversation(id, context))!
  await expect(
    conversation.submit({ type: 'input', content: 'Not a typed ACP prompt' }, context),
  ).rejects.toThrow('Send Antigravity prompts from its composer or the antigravity tool.')

  expect((await action('config', { option: 'model', value: 'gemini-flash' }, id)).status).toBe(200)
  expect((await action('prompt', { text: 'Inspect the file' }, id)).status).toBe(200)
  await until(async () => !!(await session())?.permission)
  await until(async () =>
    (await activeTasks()).some(({ record: task }) => task.kind === 'acp.turn'),
  )
  const ask = (await session())!.permission!
  expect(ask.options.map((option) => option.name)).toEqual(['Allow once', 'Reject'])
  const stale = await action('permit', { request: 'previous-request', option: 'allow' }, id)
  expect(stale.status).toBe(500)
  expect(stale.data.error).toBe('That permission request is no longer pending')
  expect((await session())?.permission).toEqual(ask)
  expect((await entries()).some((entry) => entry.kind === 'pi.tool-result')).toBe(false)
  expect((await action('permit', { request: ask.id, option: 'allow' }, id)).status).toBe(200)
  await until(async () => (await session())?.status === 'idle')
  await until(async () => (await activeTasks()).length === 0)
  const stored = await entries()
  expect(stored).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'pi.assistant',
        model: [
          expect.objectContaining({
            model: 'Gemini Flash',
            content: [{ type: 'text', text: 'Read with gemini-flash.' }],
          }),
        ],
      }),
      expect.objectContaining({
        kind: 'pi.tool-result',
        model: [expect.objectContaining({ toolName: 'read' })],
      }),
    ]),
  )

  expect((await action('prompt', { text: 'Inspect the file' }, id)).status).toBe(200)
  await until(async () => !!(await session())?.permission)
  expect((await session())?.permission?.id).not.toBe(ask.id)
  await reopen()
  await until(async () => (await session())?.status === 'offline')
  expect(JSON.stringify(await entries())).toContain('Final output before exit.')
  expect((await action('prompt', { text: 'Continue' }, id)).status).toBe(200)
  await until(async () => (await session())?.status === 'idle')
  await until(async () => (await activeTasks()).length === 0)
  expect(JSON.stringify(await entries())).toContain('Fake ACP: Continue')
  expect(JSON.stringify(await entries())).not.toContain('Do not replay this')

  expect((await action('prompt', { text: 'Inspect the file' }, id)).status).toBe(200)
  await until(async () => !!(await session())?.permission)
  expect(await post(server, `/api/conversations/${id}/abort`)).toMatchObject({
    status: 409,
    data: { error: 'Stop Antigravity with its own Stop button or Esc' },
  })
  expect((await session())?.status).toBe('running')
  expect((await action('cancel', null, id)).status).toBe(200)
  await until(async () => (await session())?.status === 'idle')
  await until(async () => (await activeTasks()).length === 0)

  expect((await action('prompt', { text: 'Inspect the file' }, id)).status).toBe(200)
  await until(async () => !!(await session())?.permission)
  const concluded = await post(server, '/api/extensions/conversations/actions/conclude', {
    args: { ids: [id] },
  })
  expect(concluded.status).toBe(200)
  expect(await session()).toMatchObject({ status: 'offline' })
  expect((await session())?.permission).toBeUndefined()
  expect(JSON.stringify(await entries()).match(/Final output before exit\./g)).toHaveLength(2)
  await expect(lstat(workspace)).rejects.toMatchObject({ code: 'ENOENT' })

  const resumed = await post(server, '/api/extensions/conversations/actions/resume', {
    args: { ids: [id] },
  })
  expect(resumed).toMatchObject({ status: 200, data: { result: { resumed: [id] } } })
  expect((await action('prompt', { text: 'Continue after conclusion' }, id)).status).toBe(200)
  await until(async () => (await session())?.status === 'idle')
  await until(async () => (await activeTasks()).length === 0)
  expect((await lstat(workspace)).isDirectory()).toBe(true)
  expect(JSON.stringify(await entries())).toContain('Fake ACP: Continue after conclusion')
})

it('runs an agent-started ACP session’s MCP call as a native Ultimate tool', async () => {
  await expect(
    server.extensions.invoke(
      'acp',
      'start',
      null,
      new AbortController().signal,
      undefined,
      'agent',
    ),
  ).rejects.toThrow('is a user-only action')
  const remote = (source: 'person' | 'agent') => {
    const outgoing = request(`${server.url}/api/extensions/acp/actions/start`, {
      method: 'POST',
      headers: {
        host: 'acp.example.ts.net',
        origin: 'https://acp.example.ts.net',
        'x-forwarded-for': '100.64.0.2',
        'tailscale-user-login': 'guest@example.com',
        [SOURCE_HEADER]: source,
        'content-type': 'application/json',
      },
    })
    const response = once(outgoing, 'response') as Promise<[IncomingMessage]>
    outgoing.end('{"args":{"isolated":false}}')
    return response.then(async ([incoming]) => ({
      status: incoming.statusCode,
      data: await json(incoming),
    }))
  }
  expect(await remote('person')).toMatchObject({
    status: 500,
    data: { error: expect.stringContaining('guest@example.com cannot') },
  })
  expect(await remote('agent')).toMatchObject({
    status: 500,
    data: { error: expect.stringContaining('Agents use the antigravity tool') },
  })
  const caller = await newConversation()
  const reply = await server.extensions.invoke(
    'acp-probe',
    'test',
    null,
    new AbortController().signal,
    caller,
    'agent',
  )
  const { id, stopReason, response } = reply as {
    id: number
    stopReason: string
    response: string
  }
  onTestFinished(async () => {
    await post(server, '/api/extensions/conversations/actions/conclude', { args: { ids: [id] } })
  })
  const output = [{ type: 'text', text: `Echo: triangle from #${id}` }]
  expect(stopReason).toBe('end_turn')
  expect(JSON.parse(response)).toEqual({ isError: false, content: output })
  const conversation = (await server.harness.conversation(parseConversationId(id), context))!
  const { entries } = await conversation.context(context)
  expect(entries.map((entry) => entry.kind)).toEqual([
    'pi.user',
    'pi.assistant',
    'pi.assistant',
    'pi.tool-result',
    'pi.assistant',
  ])
  expect(entries[0].data).toEqual({ source: 'agent', conversation: caller })
  expect(entries[1].model?.[0]).toMatchObject({
    content: [{ type: 'thinking', thinking: 'Ask Ultimate.' }],
  })
  expect(entries[2].model?.[0]).toMatchObject({
    content: [{ type: 'toolCall', name: 'echo_word', arguments: { word: 'triangle' } }],
  })
  expect(entries[3]).toMatchObject({
    byTaskId: expect.any(Number),
    model: [{ role: 'toolResult', toolName: 'echo_word', content: output, isError: false }],
  })
})

it('stopping a delegated turn cancels agy before its Ultimate tool settles', async () => {
  vi.stubEnv('FAKE_AGY_CANCELLED', cancelled)
  onTestFinished(() => {
    vi.stubEnv('FAKE_AGY_CANCELLED', undefined)
  })
  const caller = await newConversation()
  const invoke = (action: string) =>
    server.extensions.invoke(
      'acp-hold',
      action,
      null,
      new AbortController().signal,
      caller,
      'agent',
    )
  const exists = async (path: string) => (await lstat(path).catch(() => undefined)) !== undefined
  try {
    let settled = false
    const turn = invoke('test')
    void turn.then(
      () => (settled = true),
      () => (settled = true),
    )
    await until(() => exists(entered))
    await invoke('stop')
    await until(() => exists(cancelled))
    expect(settled).toBe(false)
    await invoke('release')
    await expect(turn).resolves.toMatchObject({ stopReason: 'interrupted' })
  } finally {
    await invoke('release')
  }
})

function scriptDelegation() {
  const reply: FauxResponseFactory = (transcript) => {
    const last = transcript.messages.at(-1)
    const text = last?.role === 'user' && typeof last.content === 'string' ? last.content : ''
    const call = /^Delegate: (.*)$/s.exec(text)?.[1]
    return call
      ? fauxAssistantMessage([fauxToolCall('antigravity', JSON.parse(call))], {
          stopReason: 'toolUse',
        })
      : fauxAssistantMessage('ok')
  }
  server.host.faux!.setResponses(Array.from({ length: 20 }, () => reply))
}

async function delegationCaller() {
  const id = await newConversation(join(projectRoot, 'work'))
  const tool = (await server.root.agent(context)).deferred.find(
    (one) => one.name === 'antigravity',
  )!
  await server.harness.commit((tx) => configure(tx, id, { modelTools: { add: [tool] } }), context)
  return id
}

async function delegate(id: ConversationId, args: object) {
  const handle = (await server.harness.conversation(id, context))!
  await (
    await handle.submit({ type: 'input', content: `Delegate: ${JSON.stringify(args)}` }, context)
  ).wait(context)
}

async function results(id: ConversationId, count: number) {
  const handle = (await server.harness.conversation(id, context))!
  const found = async () =>
    (await handle.context(context)).entries.filter((entry) => AntigravityResultEntry.is(entry))
  await until(async () => (await found()).length >= count)
  await handle.waitForIdle(context)
  return found()
}

it('delivers an ACP answer and continues the same Ultimate session', async () => {
  scriptDelegation()
  const caller = await delegationCaller()
  const cwd = join(projectRoot, 'work')
  await delegate(caller, { task: 'Fix the README' })
  const [first] = await results(caller, 1)
  expect(first.data).toMatchObject({
    status: 'SUCCESS',
    conversation: expect.any(Number),
    response: 'Fake ACP turn 1: Fix the README',
    cwd,
    tokens: 1234,
  })
  const id = first.data.conversation!
  expect(JSON.stringify(first.model)).toContain(`Ultimate ACP conversation #${id}`)
  expect(await server.harness.snapshot(AgentDoc, id, context)).toMatchObject({ cwd })
  const record = await server.harness.commit((tx) => tx.conversation(id), context)
  expect(record?.owner).toMatchObject({ conversationId: caller, taskId: expect.any(Number) })
  const metadata = await server.harness.snapshot(Metadata, id, context)
  expect(metadata).toMatchObject({
    label: 'antigravity',
    external: 'antigravity',
    title: 'Fix the README',
  })

  const other = await delegationCaller()
  await delegate(other, { task: 'Do not run this', conversation: id })
  const [refused] = await results(other, 1)
  expect(refused.data).toMatchObject({
    status: 'error',
    error: 'This Antigravity conversation belongs to a different caller',
  })

  await delegate(caller, { task: 'And the docs', conversation: id, wait: true })
  const all = await results(caller, 2)
  expect(all).toHaveLength(2)
  expect(all[1].data).toMatchObject({
    status: 'SUCCESS',
    conversation: id,
    response: 'Fake ACP turn 2: And the docs',
  })
  expect(all[1].data.tokens).toBeUndefined()
  const acp = (await server.harness.conversation(id, context))!
  expect(
    (await acp.context(context)).entries
      .filter((entry) => entry.kind === 'pi.user')
      .map((entry) => entry.model?.[0]),
  ).toEqual([
    expect.objectContaining({ content: 'Fix the README' }),
    expect.objectContaining({ content: 'And the docs' }),
  ])
  expect(
    (await server.harness.snapshot(PendingWork, server.root.id, context))?.pending[caller],
  ).toBeUndefined()
})

async function heldSession(caller: ConversationId) {
  await delegate(caller, { task: 'Hold until restart' })
  let acpId: ConversationId | undefined
  await until(async () => {
    const run = (await server.harness.inspect(context)).tasks.find(
      ({ record }) =>
        record.kind === 'antigravity.run' &&
        (record.input as { caller: ConversationId }).caller === caller,
    )?.record
    if (run?.state.status !== 'running') return false
    acpId = (run.state.checkpoint as { conversation?: ConversationId }).conversation
    if (acpId === undefined) return false
    return (
      (await server.harness.snapshot(Turn, acpId, context))?.open?.text === 'Waiting for restart.'
    )
  })
  return acpId!
}

it('stops the delegated ACP session before concluding its caller', async () => {
  scriptDelegation()
  const caller = await delegationCaller()
  const acpId = await heldSession(caller)
  await until(async () =>
    (await server.harness.inspect(context)).tasks.some(
      ({ record: task }) =>
        task.conversationId === acpId && task.kind === 'acp.turn' && !task.background,
    ),
  )
  expect(
    await post(server, '/api/extensions/conversations/actions/conclude', {
      args: { ids: [caller] },
    }),
  ).toMatchObject({ status: 200 })
  expect(await server.harness.snapshot(Session, acpId, context)).toMatchObject({
    status: 'offline',
  })
  await until(
    async () =>
      !(await server.harness.inspect(context)).tasks.some(
        ({ record: task }) =>
          task.conversationId === acpId && task.kind === 'acp.turn' && !task.background,
      ),
  )
  expect(
    await post(server, '/api/extensions/acp/actions/prompt', {
      conversationId: acpId,
      args: { text: 'Do not run again' },
    }),
  ).toMatchObject({
    status: 500,
    data: { error: 'This ACP conversation or its caller is concluded' },
  })
})

it('delivers an in-flight turn as interrupted after reopen without resending the prompt', async () => {
  scriptDelegation()
  const caller = await delegationCaller()
  const acpId = await heldSession(caller)
  await server.harness.close(context)
  await server.harness.close(context)
  await reopen()

  const found = await results(caller, 1)
  expect(found).toHaveLength(1)
  expect(found[0].data).toMatchObject({ status: 'interrupted', conversation: acpId })
  expect(found[0].data.error).toContain('not repeated')
  const acp = (await server.harness.conversation(acpId, context))!
  expect(
    (await acp.context(context)).entries.filter((entry) => entry.kind === 'pi.user'),
  ).toHaveLength(1)
})
