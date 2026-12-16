import type { ConversationId } from '@earendil-works/pi-durable'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { FauxResponseFactory } from '@earendil-works/pi-ai/providers/faux'
import type { Message } from '@earendil-works/pi-ai'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { context } from '../../../server/harness.ts'
import { Metadata } from '../../../server/metadata.ts'
import { fauxServer, post, sourceCopy, temp, until } from '../../../test/helpers.ts'
import { Topics } from '../server.ts'

let ultimateRoot: string
beforeAll(async () => {
  ultimateRoot = await sourceCopy(await temp())
})
const servers: Awaited<ReturnType<typeof fauxServer>>[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

const text = (message: Message) =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

async function fixture() {
  const home = await temp('ultimate-topics-')
  const project = await temp('ultimate-topics-project-')
  await mkdir(join(project, '.ultimate'), { recursive: true })
  await writeFile(
    join(project, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['topics'] }, summaryModel: 'faux/faux-1:off' }),
  )
  await mkdir(join(project, '.ultimate/agents'), { recursive: true })
  await writeFile(
    join(project, '.ultimate/agents/ultimate.md'),
    '---\nname: ultimate\naddTools: [topics, reconcile]\n---\n',
  )
  const server = await fauxServer({ ultimateRoot, projectRoot: project, home, userHome: home })
  servers.push(server)
  const requests: Message[][] = []
  const reply: FauxResponseFactory = (transcript) => {
    server.host.faux!.appendResponses([reply])
    const last = transcript.messages.findLast((m) => m.role !== 'system')!
    if (text(last).startsWith('Topic: '))
      return fauxAssistantMessage(
        JSON.stringify({
          summary: 'The fold is built and waiting on review.',
          here: 'Branch landed the fold.',
          elsewhere: 'Nothing that touches it.',
          open: 'Daniel approves the preview.',
        }),
      )
    requests.push([...transcript.messages])
    const asked = transcript.messages.some((m) => text(m).includes('write your own handoff'))
    const handedOff = transcript.messages.some((m) => text(m).includes('HANDOFF'))
    if (last.role === 'user' && asked && !handedOff)
      return fauxAssistantMessage(
        [
          fauxToolCall('reconcile', {
            context: `HANDOFF ${'about the work fold. '.repeat(12)}`,
          }),
        ],
        { stopReason: 'toolUse' },
      )
    const route = /ROUTE (\S+) (.+)/.exec(text(last))
    if (last.role === 'user' && route)
      return fauxAssistantMessage(
        [fauxToolCall('topics', { action: 'hand', id: route[1], text: route[2] })],
        {
          stopReason: 'toolUse',
        },
      )
    return fauxAssistantMessage(`answer to ${text(last).slice(0, 40)}`)
  }
  server.host.faux!.setResponses([reply])
  const ultimate = (
    await post(server, '/api/extensions/subagents/actions/standing', { args: { name: 'ultimate' } })
  ).data.result as ConversationId
  const entries = async (id: ConversationId) =>
    (await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 200), context))
      .items
  const topics = async () => (await server.harness.snapshot(Topics, ROOT_CONVERSATION_ID, context))!
  return { server, requests, ultimate, entries, topics }
}

it('a new topic forks @ultimate, writes its own handoff, then gets its catch-up note once on the next wake', async () => {
  const { server, requests, ultimate, entries, topics } = await fixture()
  await post(server, `/api/conversations/${ultimate}/submit`, {
    text: 'a long history '.repeat(50),
  })
  await server.harness.waitForIdle(context)

  const created = await post(server, '/api/extensions/topics/actions/create', {
    args: { name: 'Work fold', kind: 'feature', text: 'fold finished work' },
  })
  expect(created.data.error).toBeUndefined()
  const { id, thread } = created.data.result as { id: string; thread: ConversationId }
  expect(id).toBe('work-fold')
  await until(async () => (await topics()).topics[id]?.handoff !== undefined)
  await server.harness.waitForIdle(context)

  expect((await server.harness.snapshot(Metadata, thread, context))?.label).toBe('topic')
  const own = await entries(thread)
  expect(own.some((e) => e.kind === 'topics.handoff-ask')).toBe(true)
  expect(own.some((e) => e.kind === 'pi.reset')).toBe(true)
  const afterHandoff = requests.at(-1)!
  expect(afterHandoff.some((m) => text(m).includes('HANDOFF'))).toBe(true)
  expect(afterHandoff.some((m) => text(m).includes('a long history'))).toBe(false)

  await post(server, '/api/extensions/topics/actions/refresh', { args: { id } })
  await until(async () => (await topics()).topics[id]?.catchUp !== undefined)
  expect((await topics()).topics[id].summary).toBe('The fold is built and waiting on review.')

  await post(server, `/api/conversations/${thread}/submit`, { text: 'where are we?' })
  await server.harness.waitForIdle(context)
  const woken = requests.at(-1)!
  const catchUp = woken.findIndex((m) => text(m).includes('Catch-up for topic "Work fold"'))
  const input = woken.findIndex((m) => text(m).includes('where are we?'))
  expect(catchUp).toBeGreaterThan(-1)
  expect(input).toBeGreaterThan(catchUp)
  expect(woken[catchUp] && text(woken[catchUp])).toContain('Daniel approves the preview.')

  await post(server, `/api/conversations/${thread}/submit`, { text: 'and now?' })
  await server.harness.waitForIdle(context)
  expect((await entries(thread)).filter((e) => e.kind === 'topics.catchup')).toHaveLength(1)
})

it('kinds are data: a new kind is added, and a kind change is kept in the history', async () => {
  const { server, ultimate, topics } = await fixture()
  await post(server, `/api/conversations/${ultimate}/submit`, { text: 'hello' })
  await server.harness.waitForIdle(context)
  const { id } = (
    await post(server, '/api/extensions/topics/actions/create', {
      args: { name: 'Tester', kind: 'experiment' },
    })
  ).data.result as { id: string }
  await server.harness.waitForIdle(context)
  const updated = await post(server, '/api/extensions/topics/actions/update', {
    args: { id, kind: 'research' },
  })
  expect(updated.data.result).toMatchObject({
    kind: 'research',
    kindHistory: [{ kind: 'experiment', until: expect.any(Number) }],
  })
  expect((await topics()).kinds).toContain('research')
})

it('@ultimate hands a message to an area and its answer comes back as a reply card without a new run', async () => {
  const { server, requests, ultimate, entries, topics } = await fixture()
  await post(server, `/api/conversations/${ultimate}/submit`, { text: 'hello' })
  await server.harness.waitForIdle(context)
  const { id, thread } = (
    await post(server, '/api/extensions/topics/actions/create', {
      args: { name: 'Work fold', kind: 'feature' },
    })
  ).data.result as { id: string; thread: ConversationId }
  await until(async () => (await topics()).topics[id]?.handoff !== undefined)
  await server.harness.waitForIdle(context)

  await post(server, `/api/conversations/${ultimate}/submit`, { text: `ROUTE ${id} move it left` })
  await server.harness.waitForIdle(context)
  const main = await entries(ultimate)
  expect(main.some((e) => e.kind === 'topics.areas')).toBe(true)
  const handed = (await entries(thread)).find((e) => e.kind === 'topics.handed')
  expect(handed?.data).toMatchObject({ topic: id, text: 'move it left' })
  await until(async () => (await entries(ultimate)).some((e) => e.kind === 'topics.reply'))
  await server.harness.waitForIdle(context)
  const reply = (await entries(ultimate)).find((e) => e.kind === 'topics.reply')!
  expect(reply.data).toMatchObject({
    topic: id,
    thread,
    text: expect.stringContaining('answer to'),
  })
  const answersInMain = (await entries(ultimate)).filter((e) => e.kind === 'pi.assistant')
  expect(answersInMain.at(0)!.id).toBeLessThan(reply.id)
  expect((await topics()).topics[id].handed).toBeUndefined()
  expect(requests.length).toBeGreaterThan(0)
})
