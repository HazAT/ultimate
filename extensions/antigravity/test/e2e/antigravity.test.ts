import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import { AgentDoc, configure } from '@earendil-works/pi-durable'
import type { ConversationId } from '@earendil-works/pi-durable'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { context } from '../../../../server/harness.ts'
import { Metadata } from '../../../../server/metadata.ts'
import { fauxServer, post, removeTemp, temp, until } from '../../../../test/helpers.ts'
import { Session, Turn } from '../../../acp/updates.ts'
import { PendingWork } from '../../../coding-tools/api.ts'
import { AntigravityResultEntry } from '../../refs.ts'

type Server = Awaited<ReturnType<typeof fauxServer>>
const fake = fileURLToPath(new URL('../../../acp/test/e2e/fake-agy.mjs', import.meta.url))
let directory: string
let project: string
const servers: Server[] = []

beforeEach(async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fake)
  directory = await temp('ultimate-antigravity-')
  project = join(directory, 'project')
  const settings = join(project, '.ultimate/settings.json')
  await mkdir(dirname(settings), { recursive: true })
  await writeFile(settings, JSON.stringify({ extensions: { enable: ['acp', 'antigravity'] } }))
  await mkdir(join(project, 'work'))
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
  server.host.faux!.setResponses(Array.from({ length: 20 }, () => reply))
  return server
}

async function conversation(server: Server) {
  const id = (await post(server, '/api/conversations', { cwd: join(project, 'work') })).data
    .id as ConversationId
  const tool = (await server.root.agent(context)).deferred.find(
    (one) => one.name === 'antigravity',
  )!
  await server.harness.commit((tx) => configure(tx, id, { modelTools: { add: [tool] } }), context)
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
  return found()
}

it('delivers an ACP answer and continues the same Ultimate session', async () => {
  const server = await boot()
  const caller = await conversation(server)
  const cwd = join(project, 'work')
  await delegate(server, caller, { task: 'Fix the README' })
  const [first] = await results(server, caller, 1)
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

  const other = await conversation(server)
  await delegate(server, other, { task: 'Do not run this', conversation: id })
  const [refused] = await results(server, other, 1)
  expect(refused.data).toMatchObject({
    status: 'error',
    error: 'This Antigravity conversation belongs to a different caller',
  })

  await delegate(server, caller, { task: 'And the docs', conversation: id, wait: true })
  const all = await results(server, caller, 2)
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

async function heldSession(server: Server, caller: ConversationId) {
  await delegate(server, caller, { task: 'Hold until restart' })
  let acpId: ConversationId | undefined
  await until(async () => {
    const [run] = (
      await server.harness.commit((tx) => tx.scanTasks({ kind: 'antigravity.run' }, 1), context)
    ).items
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
  const server = await boot()
  const caller = await conversation(server)
  const acpId = await heldSession(server, caller)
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
  const server = await boot()
  const caller = await conversation(server)
  const acpId = await heldSession(server, caller)
  await server.harness.close(context)
  await server.close()
  servers.splice(0)

  const reopened = await boot()
  const found = await results(reopened, caller, 1)
  expect(found).toHaveLength(1)
  expect(found[0].data).toMatchObject({ status: 'interrupted', conversation: acpId })
  expect(found[0].data.error).toContain('not repeated')
  const acp = (await reopened.harness.conversation(acpId, context))!
  expect(
    (await acp.context(context)).entries.filter((entry) => entry.kind === 'pi.user'),
  ).toHaveLength(1)
})
