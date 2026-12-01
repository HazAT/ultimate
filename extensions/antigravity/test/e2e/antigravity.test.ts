import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { configure } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'
import { AntigravityResultEntry } from '../../refs.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const fake = fileURLToPath(new URL('./fake-agy.mjs', import.meta.url))
let directory: string
let project: string
const servers: Server[] = []

beforeEach(async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fake)
  directory = await temp('ultimate-antigravity-')
  project = join(directory, 'project')
  const settings = join(project, '.ultimate/settings.json')
  await mkdir(dirname(settings), { recursive: true })
  await writeFile(settings, JSON.stringify({ extensions: { enable: ['antigravity'] } }))
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project })
})
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  vi.unstubAllEnvs()
  await removeTemp(directory)
})

async function boot() {
  const server = await fauxServer({
    ultimateRoot: resolve('.'),
    projectRoot: project,
    home: join(directory, 'home'),
    userHome: directory,
  })
  servers.push(server)
  const reply: FauxResponseFactory = (request) => {
    const last = request.messages.at(-1)
    const text = last?.role === 'user' && typeof last.content === 'string' ? last.content : ''
    const call = /^Delegate: (.*)$/s.exec(text)?.[1]
    return call
      ? fauxAssistantMessage([fauxToolCall('antigravity', JSON.parse(call))], {
          stopReason: 'toolUse',
        })
      : fauxAssistantMessage('ok')
  }
  server.host.faux!.setResponses(Array.from({ length: 50 }, () => reply))
  return server
}

async function conversation(server: Server) {
  const id = (await post(server, '/api/conversations', {})).data.id as ConversationId
  const tool = (await server.root.agent(context)).deferred.find(
    (one) => one.name === 'antigravity',
  )!
  await server.harness.commit(
    (tx) => configure(tx, id, { cwd: project, modelTools: { add: [tool] } }),
    context,
  )
  return id
}

async function delegate(server: Server, id: ConversationId, args: object) {
  const handle = (await server.harness.conversation(id, context))!
  await (
    await handle.submit({ type: 'input', content: `Delegate: ${JSON.stringify(args)}` }, context)
  ).wait(context)
}

async function results(server: Server, id: ConversationId, count: number) {
  const handle = (await server.harness.conversation(id, context))!
  const found = async () =>
    (await handle.context(context)).entries.filter((entry) => AntigravityResultEntry.is(entry))
  await until(async () => (await found()).length >= count)
  await handle.waitForIdle(context)
  return (await found()).map((entry) => {
    if (!AntigravityResultEntry.is(entry)) throw new Error('Not an Antigravity result')
    return entry
  })
}

const calls = async () =>
  (await readFile(join(project, 'agy-calls.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as string[])

it('hands the task alone to agy in the caller directory, delivers its answer once and continues its conversation', async () => {
  const server = await boot()
  const id = await conversation(server)
  await delegate(server, id, { task: 'Fix the README' })
  const [first] = await results(server, id, 1)
  expect(first.data).toMatchObject({
    status: 'SUCCESS',
    conversation: 'agy-1',
    response: 'Did: Fix the README',
    cwd: project,
    tokens: 1234,
  })
  expect(JSON.stringify(first.model)).toContain('1234 tokens')
  expect(JSON.stringify(first.model)).toContain('pass it as `conversation` to continue')
  await delegate(server, id, { task: 'And the docs', conversation: 'agy-1' })
  const [, second] = await results(server, id, 2)
  expect(second.data.response).toBe('Did: And the docs (continued agy-1)')
  expect(await calls()).toEqual([
    ['-p', 'Fix the README', '--output-format', 'stream-json', '--dangerously-skip-permissions'],
    [
      '-p',
      'And the docs',
      '--output-format',
      'stream-json',
      '--dangerously-skip-permissions',
      '--conversation',
      'agy-1',
    ],
  ])
})

it('names the fix when agy is logged out or exits without a result', async () => {
  const server = await boot()
  const id = await conversation(server)
  await delegate(server, id, { task: 'logged out' })
  const [loggedOut] = await results(server, id, 1)
  expect(loggedOut.data).toMatchObject({ status: 'failed', exitCode: 1 })
  expect(loggedOut.data.error).toContain('run `agy` once interactively to log in')
  await delegate(server, id, { task: 'crash' })
  const [, crashed] = await results(server, id, 2)
  expect(crashed.data).toMatchObject({ status: 'failed', conversation: 'agy-1', exitCode: 3 })
  expect(crashed.data.error).toContain('agy exited 3: agy: something broke. Its full output is in')
  await delegate(server, id, { task: 'internal' })
  const [, , internal] = await results(server, id, 3)
  expect(internal.data).toMatchObject({ status: 'ERROR', exitCode: 1 })
  expect(internal.data.error).toContain('agy exited 1: internal error. Its full output is in')
  expect(internal.data.error).toContain('call antigravity again with this conversation')
  vi.stubEnv('ULTIMATE_AGY_COMMAND', join(directory, 'no-such-agy'))
  await delegate(server, id, { task: 'anything' })
  const [, , , missing] = await results(server, id, 4)
  expect(missing.data.error).toContain('was not found: install the Antigravity CLI')
})

it.each([
  { title: 'a new run once agy named its conversation', args: {}, expected: 'agy-1' },
  { title: 'a continuation', args: { conversation: 'agy-7' }, expected: 'agy-7' },
])(
  'delivers $title cut off by a restart as interrupted with its conversation, without running agy again',
  async ({ args, expected }) => {
    const server = await boot()
    const id = await conversation(server)
    await delegate(server, id, { task: 'wait for go', ...args })
    const running = async () =>
      (
        await server.harness.commit(
          (tx) => tx.scanTasks({ kind: 'antigravity.run' }, 1, undefined),
          context,
        )
      ).items[0]
    await until(async () => {
      if (args.conversation) return (await calls().catch(() => [])).length === 1
      const state = (await running())?.state
      return (
        state?.status === 'running' &&
        (state.checkpoint as { conversation?: string }).conversation === expected
      )
    })
    await server.close()
    servers.splice(0)
    await writeFile(join(project, 'go'), '')
    const reopened = await boot()
    const found = await results(reopened, id, 1)
    expect(found).toHaveLength(1)
    expect(found[0].data).toMatchObject({ status: 'interrupted', conversation: expected })
    expect(found[0].data.error).toContain('not repeated')
    expect(await calls()).toHaveLength(1)
  },
)
