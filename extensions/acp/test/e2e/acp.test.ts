import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { AgentDoc, ROOT_CONVERSATION_ID } from '@earendil-works/pi-durable'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { json } from 'node:stream/consumers'
import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, vi } from 'vitest'
import { parseConversationId } from '../../../../lib/ids.shared.ts'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import { fauxServer, post, temp, until } from '../../../../test/helpers.ts'
import { NoteEntry } from '../../../entries/api.ts'
import { Messages } from '../../../messages/api.ts'
import { Session } from '../../updates.ts'

it('streams the fake ACP agent, binds approval to the request, and saves output before shutdown or conclusion', async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
  const home = await temp()
  const projectRoot = join(home, 'project')
  const settings = join(projectRoot, '.ultimate/settings.json')
  await mkdir(dirname(settings), { recursive: true })
  await writeFile(settings, JSON.stringify({ extensions: { enable: ['acp'] } }))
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
  const open = () =>
    fauxServer({
      ultimateRoot: resolve('.'),
      projectRoot,
      home: join(home, 'state'),
      userHome: home,
    })
  let server = await open()
  const action = (name: string, args: unknown, conversationId?: number) =>
    post(server, `/api/extensions/acp/actions/${name}`, { args, conversationId })
  try {
    const started = await action('start', { isolated: true })
    expect(started.status).toBe(200)
    const id = parseConversationId(started.data.result.id)
    const session = () => server.harness.snapshot(Session, id, context)
    const activeTasks = async () =>
      (await server.harness.inspect(context)).tasks.filter(
        ({ record: task }) => task.conversationId === id && !task.background,
      )
    const entries = async () =>
      (await server.harness.commit((tx) => tx.scanEntries({ conversationId: id }, 20), context))
        .items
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

    expect((await action('config', { option: 'model', value: 'gemini-flash' }, id)).status).toBe(
      200,
    )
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
    await server.close()
    server = await open()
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
  } finally {
    await server.close()
  }
})

it('runs an agent-started ACP session’s MCP call as a native Ultimate tool', async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
  const home = await temp()
  const projectRoot = join(home, 'project')
  const extension = join(projectRoot, '.ultimate/extensions/acp-probe')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['acp'] } }),
  )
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
  const server = await fauxServer({ ultimateRoot: resolve('.'), home, projectRoot, userHome: home })
  try {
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
    const caller = server.root.id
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
  } finally {
    await server.close()
  }
})

it('stopping a delegated turn cancels agy before its Ultimate tool settles', async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
  const home = await temp()
  const projectRoot = join(home, 'project')
  const entered = join(home, 'entered')
  const cancelled = join(home, 'cancelled')
  vi.stubEnv('FAKE_AGY_CANCELLED', cancelled)
  const extension = join(projectRoot, '.ultimate/extensions/acp-hold')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['acp'] } }),
  )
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
  const server = await fauxServer({ ultimateRoot: resolve('.'), home, projectRoot, userHome: home })
  const invoke = (action: string) =>
    server.extensions.invoke(
      'acp-hold',
      action,
      null,
      new AbortController().signal,
      server.root.id,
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
    await server.close()
  }
})

it('delivers board messages to an ACP conversation when idle, busy or offline, and prepends unread notes', async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
  const home = await temp()
  const projectRoot = join(home, 'project')
  const extension = join(projectRoot, '.ultimate/extensions/acp-msg')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['acp'] } }),
  )
  await writeFile(
    join(extension, 'server.ts'),
    `
    import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
    import { defineExtension } from '@earendil-works/pi-durable'
    import { MessagesApi } from ${JSON.stringify(resolve('extensions/messages/api.ts'))}

    export default defineExtension({ name: 'acp-msg' })
    export const actions = {
      async send(args, { host, conversationId }) {
        const { to, text, requestId } = args
        return host.need(MessagesApi).send(conversationId, { to, text, reply: false }, requestId, BACKGROUND_CONTEXT)
      },
    }
  `,
  )
  const open = () =>
    fauxServer({
      ultimateRoot: resolve('.'),
      projectRoot,
      home: join(home, 'state'),
      userHome: home,
    })
  let server = await open()
  const action = (name: string, args: unknown, conversationId?: number) =>
    post(server, `/api/extensions/acp/actions/${name}`, { args, conversationId })
  const sendBoardMessage = (to: string, text: string, requestId: string) =>
    server.extensions.invoke(
      'acp-msg',
      'send',
      { to, text, requestId },
      new AbortController().signal,
      server.root.id,
      'agent',
    ) as Promise<number>
  const messageOf = async (messageId: number) =>
    (await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))?.messages.find(
      (item) => item.id === messageId,
    )
  const entriesOf = async (id: ReturnType<typeof parseConversationId>) =>
    (
      await server.harness.commit(
        (tx) => tx.scanEntries({ conversationId: id, order: 'ascending' }, 50),
        context,
      )
    ).items
  try {
    const started = await action('start', { isolated: false })
    expect(started.status).toBe(200)
    const id = parseConversationId(started.data.result.id)
    const session = () => server.harness.snapshot(Session, id, context)
    await until(async () => (await session())?.status === 'idle')

    const first = await sendBoardMessage(`#${id}`, 'Six questions for the team', 'acp-msg-1')
    await until(async () => (await messageOf(first))?.answer !== undefined)
    expect(await messageOf(first)).toMatchObject({ state: 'delivered' })
    const firstEntries = await entriesOf(id)
    expect(JSON.stringify(firstEntries)).toContain('Six questions for the team')
    expect(firstEntries.find((entry) => entry.kind === 'board.message')).toMatchObject({
      kind: 'board.message',
      input: true,
    })

    expect((await action('prompt', { text: 'Inspect the file' }, id)).status).toBe(200)
    await until(async () => !!(await session())?.permission)
    const ask = (await session())!.permission!
    const queued = await sendBoardMessage(`#${id}`, 'Follow up after turn', 'acp-msg-2')
    expect((await messageOf(queued))?.state).toBe('sent')
    expect((await action('permit', { request: ask.id, option: 'allow' }, id)).status).toBe(200)
    await until(async () => (await messageOf(queued))?.answer !== undefined)
    expect(await messageOf(queued)).toMatchObject({ state: 'delivered' })
    expect(JSON.stringify(await entriesOf(id))).toContain('Follow up after turn')

    const conversation = (await server.harness.conversation(id, context))!
    await conversation.submit(
      {
        type: 'write',
        requestId: 'acp-note-1',
        entry: {
          kind: NoteEntry.kind,
          data: { from: server.root.id, text: 'Background update' },
          model: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Note from root:\nBackground update' },
                { type: 'image', data: 'AQID', mimeType: 'image/png' },
              ],
              timestamp: 1,
            },
          ],
        },
      },
      context,
    )
    expect((await session())?.status).toBe('idle')
    await server.close()
    vi.stubEnv('ULTIMATE_AGY_COMMAND', join(home, 'missing-agy'))
    server = await open()
    await until(async () => (await session())?.status === 'offline')
    expect((await action('prompt', { text: 'Try while broken' }, id)).status).toBe(200)
    await until(async () => Boolean((await session())?.error))
    vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
    expect((await action('prompt', { text: 'What arrived?' }, id)).status).toBe(200)
    await until(async () => (await session())?.status === 'idle')
    const afterNote = (await entriesOf(id))
      .filter((entry) => entry.kind === 'pi.assistant')
      .map((entry) => JSON.stringify(entry.model))
      .at(-1)
    expect(afterNote).toContain('1 image')
    expect(afterNote).toContain('Background update')
    expect(afterNote).toContain('What arrived?')

    expect((await action('prompt', { text: 'Only this' }, id)).status).toBe(200)
    await until(async () => (await session())?.status === 'idle')
    const afterOnlyThis = (await entriesOf(id))
      .filter((entry) => entry.kind === 'pi.assistant')
      .map((entry) => JSON.stringify(entry.model))
      .at(-1)
    expect(afterOnlyThis).toContain('Only this')
    expect(afterOnlyThis).not.toContain('Background update')

    expect((await action('prompt', { text: 'Inspect the file' }, id)).status).toBe(200)
    await until(async () => !!(await session())?.permission)
    const queuedAcrossRestart = await sendBoardMessage(
      `#${id}`,
      'Queued before clean shutdown',
      'acp-msg-3',
    )
    expect((await messageOf(queuedAcrossRestart))?.state).toBe('sent')
    await server.close()
    server = await open()
    await until(async () => (await messageOf(queuedAcrossRestart))?.answer !== undefined)
    expect(await messageOf(queuedAcrossRestart)).toMatchObject({ state: 'delivered' })
    expect((await session())?.status).toBe('idle')
    expect(JSON.stringify(await entriesOf(id))).toContain('Queued before clean shutdown')
  } finally {
    await server.close()
  }
})

it('guards ACP ask cards, settles replies across trailing plans and restarts, and enforces delegated caller ownership', async () => {
  vi.stubEnv('ULTIMATE_AGY_COMMAND', fileURLToPath(new URL('./fake-agy.mjs', import.meta.url)))
  const home = await temp()
  const projectRoot = join(home, 'project')
  const extension = join(projectRoot, '.ultimate/extensions/acp-cards')
  await mkdir(extension, { recursive: true })
  await writeFile(
    join(projectRoot, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['acp'] } }),
  )
  await writeFile(
    join(extension, 'server.ts'),
    `
    import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
    import { defineExtension } from '@earendil-works/pi-durable'
    import { AcpApi } from ${JSON.stringify(resolve('extensions/acp/api.ts'))}
    import { MessagesApi } from ${JSON.stringify(resolve('extensions/messages/api.ts'))}
    import { send } from ${JSON.stringify(resolve('extensions/messages/send.ts'))}

    export default (host) => {
      host.access.allow({
        origin: 'https://acp.example.ts.net',
        verify: async ({ headers }) => headers['tailscale-user-login'] === 'guest@example.com'
          ? { login: 'guest@example.com' } : undefined,
      })
      return defineExtension({ name: 'acp-cards' })
    }
    export const actions = {
      async ask(args, { host }) {
        return send(
          host,
          args.from,
          {
            to: 'user',
            text: args.text,
            reply: true,
            questions: [{ kind: 'text', text: 'Your answer' }],
          },
          BACKGROUND_CONTEXT,
        )
      },
      async delegate(_args, { host, conversationId }) {
        return host.need(AcpApi).start({ cwd: host.projectRoot, caller: conversationId, skipPermissions: true })
      },
      async peerSend(args, { host }) {
        const peer = await host.harness().commit((tx) => tx.createConversation({ ownership: { kind: 'ownerless' } }), BACKGROUND_CONTEXT)
        return host.need(MessagesApi).send(peer.id, { to: '#' + args.to, text: 'Peer hijack', reply: false }, 'peer-1', BACKGROUND_CONTEXT)
      },
    }
  `,
  )
  const open = () =>
    fauxServer({
      ultimateRoot: resolve('.'),
      projectRoot,
      home: join(home, 'state'),
      userHome: home,
    })
  let server = await open()
  const action = (name: string, args: unknown, conversationId?: number) =>
    post(server, `/api/extensions/acp/actions/${name}`, { args, conversationId })
  const messageOf = async (messageId: number) =>
    (await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))?.messages.find(
      (item) => item.id === messageId,
    )
  const guestPost = (path: string, body: unknown) => {
    const outgoing = request(`${server.url}${path}`, {
      method: 'POST',
      headers: {
        host: 'acp.example.ts.net',
        origin: 'https://acp.example.ts.net',
        'x-forwarded-for': '100.64.0.2',
        'tailscale-user-login': 'guest@example.com',
        [SOURCE_HEADER]: 'person',
        'content-type': 'application/json',
      },
    })
    const response = once(outgoing, 'response') as Promise<[IncomingMessage]>
    outgoing.end(JSON.stringify(body))
    return response.then(async ([incoming]) => ({
      status: incoming.statusCode,
      data: await json(incoming),
    }))
  }
  try {
    const started = await action('start', { isolated: false })
    expect(started.status).toBe(200)
    const id = parseConversationId(started.data.result.id)
    const session = () => server.harness.snapshot(Session, id, context)
    await until(async () => (await session())?.status === 'idle')

    const cardId = (await server.extensions.invoke(
      'acp-cards',
      'ask',
      { from: id, text: 'Approve step?' },
      new AbortController().signal,
      server.root.id,
      'agent',
    )) as number
    expect(
      await guestPost('/api/extensions/questions/actions/answer', {
        args: { messageId: cardId, answers: [{ question: 'Your answer', answer: 'Yes' }] },
      }),
    ).toMatchObject({
      status: 500,
      data: { error: expect.stringContaining('guest@example.com cannot') },
    })
    expect((await messageOf(cardId))?.state).toBe('delivered')
    expect(
      await guestPost('/api/extensions/questions/actions/dismiss', {
        args: { messageId: cardId },
      }),
    ).toMatchObject({
      status: 500,
      data: { error: expect.stringContaining('guest@example.com cannot') },
    })
    expect((await messageOf(cardId))?.state).toBe('delivered')

    const answered = await post(server, '/api/extensions/questions/actions/answer', {
      args: {
        messageId: cardId,
        answers: [{ question: 'Your answer', answer: 'Proceed with trailing plan' }],
      },
    })
    expect(answered.status).toBe(200)
    const replyId = answered.data.result.id as number
    await until(async () => (await messageOf(replyId))?.state === 'answered')
    const allAfterPlan =
      (await server.harness.snapshot(Messages, ROOT_CONVERSATION_ID, context))?.messages ?? []
    expect(allAfterPlan.find((item) => item.re === replyId)).toMatchObject({
      text: 'Answer before plan.',
      state: 'delivered',
    })

    const card2 = (await server.extensions.invoke(
      'acp-cards',
      'ask',
      { from: id, text: 'Run file inspection?' },
      new AbortController().signal,
      server.root.id,
      'agent',
    )) as number
    const answered2 = await post(server, '/api/extensions/questions/actions/answer', {
      args: {
        messageId: card2,
        answers: [{ question: 'Your answer', answer: 'Inspect the file' }],
      },
    })
    expect(answered2.status).toBe(200)
    const reply2 = answered2.data.result.id as number
    await until(async () => (await messageOf(reply2))?.state === 'delivered')
    await server.close()
    server = await open()
    await until(async () => (await messageOf(reply2))?.state === 'stopped')
    expect((await messageOf(reply2))?.error).toContain('prompt was not repeated')

    const delegated = (await server.extensions.invoke(
      'acp-cards',
      'delegate',
      null,
      new AbortController().signal,
      server.root.id,
      'agent',
    )) as number
    await expect(
      server.extensions.invoke(
        'acp-cards',
        'peerSend',
        { to: delegated },
        new AbortController().signal,
        server.root.id,
        'agent',
      ),
    ).rejects.toThrow('This Antigravity conversation belongs to a different caller')
  } finally {
    await server.close()
  }
})
