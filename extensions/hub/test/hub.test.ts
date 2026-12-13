import { realpath } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { diffRevisions } from '@earendil-works/chord/delta'
import type { JsonValue } from '@earendil-works/chord/json'
import { ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { afterEach, expect, it } from 'vitest'
import { projectHome } from '../../../lib/project-paths.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { Push } from '../../push/api.ts'
import { createTestExtensionHost, openers, temp, until } from '../../../test/helpers.ts'
import hubExtension, { actions, docs } from '../server.ts'
import type { Source, UnreadAnswer } from '../refs.ts'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

const at = 1_700_000_000_000
const question = (id: number, text: string, extra: object = {}) => ({
  id,
  from: 7,
  to: 'user',
  text,
  at,
  reply: true,
  state: 'delivered',
  ...extra,
})
const todo = (id: number, text: string, extra: object = {}) => ({
  id,
  kind: 'todo',
  text,
  owner: 'user',
  at,
  ...extra,
})

const bodyOf = async (request: IncomingMessage) => {
  let text = ''
  for await (const chunk of request) text += String(chunk)
  return text
}

async function fakeInstance(answers = false) {
  const now = Date.now()
  const ui = { 'ext.conversations.seenSince': now - 100, 'ext.conversations.seen': {} }
  const histories: string[] = []
  const documents: Record<string, { [key: string]: JsonValue }> = {
    board: {
      next: 4,
      messages: [
        question(2, 'Already answered', { state: 'answered' }),
        question(3, 'Pick a date for the trip\nIt has to be in May'),
      ],
    },
    todos: {
      next: 4,
      items: [
        todo(1, 'Call the plumber', { conversation: 7 }),
        todo(2, 'Agent chore', { owner: 'ultimate' }),
        todo(3, 'Finished', { done: at }),
      ],
    },
  }
  if (answers) {
    documents['ultimate.conversation-overview'] = {
      conversations: {
        7: { runState: 'answered', answerId: 20, userInput: { id: 10, at: now - 50 } },
      },
    }
    ;(documents.board.messages as JsonValue[]).push(
      question(9, 'Dismissed question', { at: now, state: 'dismissed' }),
    )
    ;(documents.todos.items as JsonValue[]).push(
      todo(10, 'Dismissed notice', { kind: 'notice', done: now }),
    )
  }
  const streams = new Set<ServerResponse>()
  const posted: { source?: string; args: unknown }[] = []
  const write = (name: string, data: unknown, sub?: number) => {
    for (const stream of streams)
      stream.write(
        `event: ${name}\n${sub === undefined ? '' : `data: ${sub}\n`}data: ${JSON.stringify(data)}\n\n`,
      )
  }
  const change = (kind: string, mutate: (doc: { [key: string]: JsonValue }) => void) => {
    const before = structuredClone(documents[kind])
    mutate(documents[kind])
    write('docOps', { kind, ops: diffRevisions(before, documents[kind]) }, 1)
  }
  const server = createServer(async (request, response) => {
    const body = await bodyOf(request)
    if (request.method === 'GET' && request.url === '/api/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write('retry: 500\n\n')
      streams.add(response)
      request.on('close', () => streams.delete(response))
      write('stream', { id: 'fake-stream' })
      write('conversations', [
        { id: 7, title: 'Plan the trip', busy: false, ...(answers && { answerAt: now }) },
      ])
      write('ui', { value: ui })
      write('tasks', { tasks: {} })
      write('heartbeat', {})
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    if (request.url === '/api/events/fake-stream') {
      const { subscribe } = JSON.parse(body) as { subscribe: { sub: number; docs: string[] }[] }
      for (const kind of subscribe[0].docs)
        write('doc', { kind, value: documents[kind] }, subscribe[0].sub)
      response.end(JSON.stringify({ ok: true, refused: {} }))
      return
    }
    if (request.url === '/api/extensions/conversations/actions/seen') {
      const { args } = JSON.parse(body) as { args: { id: number; at: number } }
      posted.push({ source: request.headers['x-ultimate-source'] as string, args })
      const before = structuredClone(ui)
      ui['ext.conversations.seen'] = { [args.id]: args.at }
      write('uiOps', { ops: diffRevisions(before, ui) })
      response.end(JSON.stringify({ result: null }))
      return
    }
    if (request.url?.startsWith('/api/conversations/7/history?')) {
      histories.push(request.url)
      const answer = request.url.endsWith('before=21')
      response.end(
        JSON.stringify({
          entries: [
            {
              id: answer ? 20 : 10,
              model: [
                {
                  role: answer ? 'assistant' : 'user',
                  content: answer
                    ? [{ type: 'text', text: '**The trip is booked.** Details below.' }]
                    : 'Answer to message 8:\nMay works for me.\nMore later.',
                },
              ],
            },
          ],
        }),
      )
      return
    }
    if (request.url === '/api/extensions/messages/actions/answer') {
      const { args } = JSON.parse(body) as { args: { messageId: number } }
      posted.push({ source: request.headers['x-ultimate-source'] as string, args })
      change('board', (doc) => {
        const message = (doc.messages as { id: number; state: string }[]).find(
          (each) => each.id === args.messageId,
        )!
        message.state = 'answered'
      })
      response.end(JSON.stringify({ result: { id: 9 } }))
      return
    }
    if (request.url === '/api/extensions/subagents/actions/standing') {
      response.end(JSON.stringify({ result: 12 }))
      return
    }
    if (request.url === '/api/conversations/12/submit') {
      posted.push({
        source: request.headers['x-ultimate-source'] as string,
        args: JSON.parse(body),
      })
      response.end(JSON.stringify({ submissionId: 'one' }))
      return
    }
    response.end(JSON.stringify({ error: 'unexpected' }))
  })
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening))
  const close = () => {
    server.closeAllConnections()
    return new Promise((closed) => server.close(closed))
  }
  cleanups.push(close)
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    change,
    posted,
    histories,
    now,
    close,
  }
}

async function hubFixture(instanceUrl: string, localUrl = 'http://127.0.0.1:1') {
  const projectRoot = await realpath(await temp('hub-project-'))
  const userHome = await temp('hub-user-')
  const home = projectHome(projectRoot, userHome)
  const prepared = await prepareHarness({ ultimateRoot: projectRoot, projectRoot, userHome, home })
  const lifecycle = openers()
  const notified: Push[] = []
  const closed: string[] = []
  const notices: string[] = []
  let opened: OpenHost | undefined
  const host = createTestExtensionHost({
    ...prepared,
    harness: () => opened!.harness,
    onOpen: lifecycle.onOpen,
    invoke: async (name: string, action: string) => {
      expect(`${name}/${action}`).toBe('projects/list')
      return [
        { name: 'ultimate', url: localUrl, current: true },
        { name: 'home', url: instanceUrl, current: false },
      ]
    },
    want: () => ({
      notify: async (push: Push) => void notified.push(push),
      close: async (tag: string) => void closed.push(tag),
    }),
    notice: (message: string) => void notices.push(message),
  })
  prepared.registry.install(hubExtension(host))
  opened = await prepared.open()
  await lifecycle.open()
  cleanups.push(async () => {
    await lifecycle.close()
    await opened.close()
  })
  const ctx = (source: 'person' | 'agent') =>
    ({
      host,
      by: { source },
      signal: new AbortController().signal,
      uiChanged: async () => {},
    }) as unknown as ActionContext
  const read = async () =>
    (await actions.sources(null, ctx('person'))) as { sources: Source[]; answers: UnreadAnswer[] }
  const sources = async () => (await read()).sources
  const pushed = async () =>
    (await opened.harness.snapshot(docs[0], ROOT_CONVERSATION_ID, context))?.pushed
  return { ctx, read, sources, notified, closed, notices, pushed }
}

it('mirrors another instance live, pushes its urgent questions once, answers through it and keeps the last lists offline', async () => {
  const instance = await fakeInstance()
  const hub = await hubFixture(instance.url)

  await until(async () => (await hub.sources())[0]?.items.length === 1)
  const [first] = await hub.sources()
  expect(first).toMatchObject({ key: 'home', label: 'home', url: instance.url, urgent: false })
  expect(first.offline).toBeUndefined()
  expect(first.messages.map((message) => message.id)).toEqual([3])
  expect(first.items.map((item) => item.id)).toEqual([1])
  expect(first.titles).toEqual({ 7: 'Plan the trip' })

  instance.change('todos', (doc) => void (doc.items as JsonValue[]).push(todo(4, 'Renew passport')))
  await until(async () => (await hub.sources())[0].items.length === 2)
  expect(hub.notified).toEqual([])

  instance.change(
    'board',
    (doc) =>
      void (doc.messages as JsonValue[]).push(
        question(5, 'Approve the transfer?', { urgent: true }),
      ),
  )
  await until(() => hub.notified.length === 1)
  expect(hub.notified[0]).toEqual({
    title: 'home: Plan the trip',
    body: 'Approve the transfer?',
    tag: 'home/message:5',
    path: '/?inbox=home%2Fmessage%3A5',
    urgency: 'high',
  })
  instance.change(
    'board',
    (doc) =>
      void (doc.messages as JsonValue[]).push(question(6, 'Sign the lease?', { urgent: true })),
  )
  await until(() => hub.notified.length === 2)
  expect(hub.notified.map((push) => push.tag)).toEqual(['home/message:5', 'home/message:6'])

  expect(
    await actions.answer({ source: 'home', messageId: 5, text: 'Yes' }, hub.ctx('person')),
  ).toEqual({ id: 9 })
  expect(instance.posted[0]).toEqual({ source: 'person', args: { messageId: 5, text: 'Yes' } })
  expect(
    await actions.ask({ source: 'home', text: 'Help me with to-do #1' }, hub.ctx('person')),
  ).toEqual({ conversation: 12 })
  expect(instance.posted[1]).toEqual({
    source: 'person',
    args: { text: 'Help me with to-do #1', whenBusy: 'followUp' },
  })
  await until(() => hub.closed.length === 1)
  expect(hub.closed).toEqual(['home/message:5'])
  await until(async () => (await hub.pushed())?.length === 1)
  expect(await hub.pushed()).toEqual(['home/message:6'])

  await instance.close()
  await until(async () => (await hub.sources())[0].offline !== undefined)
  const [offline] = await hub.sources()
  expect(offline.messages.map((message) => message.id)).toEqual([3, 6])
  expect(offline.items.map((item) => item.id)).toEqual([1, 4])
  await expect(
    actions.dismiss({ source: 'home', messageId: 6 }, hub.ctx('person')),
  ).rejects.toThrow(/home is offline since .*read-only until it reconnects/)
  expect(hub.notified).toHaveLength(2)
  expect(hub.notices).toEqual([])
})

it("refuses an agent acting on another project's items", async () => {
  const ctx = { by: { source: 'agent' } } as unknown as ActionContext
  for (const [action, args] of [
    ['answer', { source: 'home', messageId: 3, text: 'Yes' }],
    ['dismiss', { source: 'home', messageId: 3 }],
    ['seen', { source: 'home', conversation: 7, at }],
    ['done', { source: 'home', id: 1 }],
    ['ask', { source: 'home', text: 'Help me with to-do #1' }],
    ['urgent', { source: 'home', urgent: true }],
  ] as const)
    await expect(actions[action](args, ctx)).rejects.toThrow(
      "Only the user acts on another project's items from the hub; message that project's @ultimate instead",
    )
})

it('reads each instance’s unread answers live and tells only the owning instance when seen', async () => {
  const own = await fakeInstance(true)
  const other = await fakeInstance(true)
  const hub = await hubFixture(other.url, own.url)
  await until(async () => (await hub.read()).answers.length === 2)
  const { sources, answers } = await hub.read()
  expect(sources.map((source) => source.key)).toEqual(['home'])
  expect(sources[0].messages.map((message) => message.id)).toEqual([3, 9])
  expect(sources[0].items.map((item) => item.id)).toEqual([1, 10])
  expect(answers).toEqual([
    {
      label: 'ultimate',
      conversation: 7,
      name: '#7',
      at: own.now,
      summary: 'The trip is booked. Details below.',
      asked: 'May works for me.',
    },
    {
      source: 'home',
      label: 'home',
      conversation: 7,
      name: '#7',
      at: other.now,
      summary: 'The trip is booked. Details below.',
      asked: 'May works for me.',
    },
  ])
  expect(own.histories).toHaveLength(2)
  expect(other.histories).toHaveLength(2)
  expect(hub.notified).toEqual([])

  await actions.seen({ source: 'home', conversation: 7, at: other.now }, hub.ctx('person'))
  expect(other.posted).toEqual([{ source: 'person', args: { id: 7, at: other.now } }])
  expect(own.posted).toEqual([])
  await until(async () => (await hub.read()).answers.length === 1)
  expect((await hub.read()).answers[0].source).toBeUndefined()

  await actions.seen({ conversation: 7, at: own.now }, hub.ctx('person'))
  expect(own.posted).toEqual([{ source: 'person', args: { id: 7, at: own.now } }])
  await until(async () => (await hub.read()).answers.length === 0)
})
