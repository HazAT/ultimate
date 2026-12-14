import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import {
  defineExtension,
  defineTool,
  LiveDoc,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import type { ConversationId, Tx } from '@earendil-works/pi-durable'
import { obj } from '@earendil-works/pi-schema'
import { afterEach, expect, it, vi } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { Metadata } from '../../../server/metadata.ts'
import { apis, createTestExtensionHost, eventHost, temp, until } from '../../../test/helpers.ts'
import type { RunningPreview } from '../../instance/api.ts'
import { Branch } from '../../lineage/api.ts'
import { Messages, MessageSent } from '../../messages/api.ts'
import { createChild } from '../../subagents/children.ts'
import type { SubagentsService } from '../../subagents/api.ts'
import { SubmitAfter, submitAfter } from '../../conversations/submit.ts'
import { gather } from '../gather.ts'
import { VerdictEntry } from '../refs.ts'
import showme, { actions, Scripts } from '../server.ts'
import { recordingIn, verdictTool, watch, watchTool } from '../watch.ts'

const previewUrl = 'http://ultimate.localhost:12345'
const words = 'Make filtering easy.'
const intent = `The user asked, "${words}" Implement it in extensions/sample/server.ts: (1) edit; (2) test.`
const brief = 'Help users find a conversation by filtering the list.'
const question = 'A filter box now sits above the conversation list; should it stay visible?'
const blind = {
  brief,
  quotedInBrief: [words],
  question,
  userInputs: [],
  answeredQuestions: [],
  previewUrl,
}
const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
})

async function fixture() {
  const root = await temp('ultimate-showme-')
  await mkdir(join(root, '.ultimate'))
  await writeFile(
    join(root, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['showme'] } }),
  )
  const faux = fauxProvider()
  const prepared = await prepareHarness({
    ultimateRoot: resolve('.'),
    projectRoot: root,
    userHome: root,
    home: root,
    faux,
  })
  let opened: OpenHost
  const events = eventHost(() => opened.harness, 'showme')
  const previews: RunningPreview[] = []
  const services = apis()
  const resources = new Map<string, unknown>()
  const host = createTestExtensionHost({
    ...prepared,
    ...events,
    ...services,
    harness: () => opened.harness,
    metadata: Metadata,
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
  })
  const children: ConversationId[] = []
  const create = async (tx: Tx, options: Parameters<SubagentsService['createChild']>[1]) => {
    const child = await createChild(host, tx, options)
    children.push(child.id)
    return child
  }
  const rewrite = vi.fn<() => Promise<{ text: string; stopReason: string }>>(async () => ({
    text: JSON.stringify({ brief, quotedInBrief: [words], question }),
    stopReason: 'stop',
  }))
  services.provided.set('conversations', {
    submitAfter,
    summaryModel: async () => ({ provider: 'faux', id: 'test', thinking: 'off' }),
    askSummaryModel: rewrite,
    setAutomaticSummaries: async () => {},
  })
  services.provided.set('instance', { running: async () => previews })
  services.provided.set('subagents', { createChild: create })
  const sent: { from: ConversationId; to: string; text: string; requestId: string }[] = []
  services.provided.set('messages', {
    send: async (from: ConversationId, input: { to: string; text: string }, requestId: string) => {
      if (!sent.some((each) => each.requestId === requestId))
        sent.push({ from, to: input.to, text: input.text, requestId })
      return sent.length
    },
  })
  const fakeTool = (name: string) =>
    defineTool({
      name,
      description: name,
      parameters: obj({}),
      execute: async () => ({ output: [] }),
    })
  prepared.registry.install(
    defineExtension({ name: 'browser', tools: [fakeTool('browser'), fakeTool('screenshot')] }),
  )
  prepared.registry.install(defineExtension({ name: 'conversations', tasks: [SubmitAfter] }))
  prepared.registry.install(showme(host))
  opened = await prepared.open()
  await events.start()
  closes.push(async () => {
    await events.stop()
    await opened.close()
  })
  const branch = () =>
    opened.harness.commit(async (tx) => {
      const id = (await tx.createConversation({ ownership: { kind: 'ownerless' } })).id
      const entry = await tx.appendEntry(id, {
        kind: 'pi.user',
        model: [{ role: 'user', content: intent, timestamp: 0 }],
      })
      ;(await tx.doc(Branch, id)).branch = { from: ROOT_CONVERSATION_ID, at: entry.id, intent }
      return id
    }, context)
  const ask = (from: ConversationId, message: number, reply = true) =>
    opened.harness.commit(async (tx) => {
      const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
      if (!log.messages.some(({ id }) => id === message))
        log.messages.push({
          id: message,
          at: 0,
          from,
          to: 'user',
          reply,
          state: 'delivered',
          text: 'Q',
        })
      return host.emit(tx, MessageSent, { from, to: 'user', message, reply, steer: false })
    }, context)
  const script = async (id: ConversationId, message: number) =>
    (await opened.harness.snapshot(Scripts, id, context))?.[message]
  return {
    root,
    host,
    h: opened.harness,
    faux,
    previews,
    children,
    rewrite,
    sent,
    branch,
    ask,
    script,
    settleEvents: () => until(events.settled),
  }
}

it('gathers branch inputs from the person up to the ask, a skill command as typed and never a skill body, quoted intent, the asked question rewritten, and verbatim answers without options', async () => {
  const f = await fixture()
  const branch = await f.branch()
  const answer =
    'How should this open?: Inline\n\n2a,c. Where?: CLI, with flags, Web\n\nNote: Dialog would not work. Give it a shortcut.'
  const input = 'Give me a keyboard shortcut.'
  await f.h.commit(async (tx) => {
    await tx.appendEntry(branch, {
      kind: 'pi.user',
      data: { device: 'desktop chrome on linux' },
      model: [{ role: 'user', content: input, timestamp: 2 }],
    })
    await tx.appendEntry(branch, {
      kind: 'pi.user',
      model: [{ role: 'user', content: 'OTHER_AGENT_MESSAGE', timestamp: 2 }],
    })
    await tx.appendEntry(branch, {
      kind: 'pi.user',
      data: { device: 'desktop chrome on linux' },
      model: [
        {
          role: 'user',
          content:
            'my draft first <skill name="verify-ui" location="/x/SKILL.md">\nMERGED_SKILL_BODY\n</skill>\n\nalso this',
          timestamp: 3,
        },
      ],
    })
    await tx.appendEntry(branch, {
      kind: 'pi.user',
      data: {
        device: 'desktop chrome on linux',
        typed:
          '/skill:ship now <skill name="verify-ui" location="/x/SKILL.md">\nRECALLED_SKILL_BODY\n</skill>',
      },
      model: [{ role: 'user', content: 'EXPANDED_SHIP', timestamp: 3 }],
    })
    await tx.appendEntry(branch, {
      kind: 'pi.user',
      data: { device: 'desktop chrome on linux', typed: '/skill:verify-ui check the inbox' },
      model: [
        {
          role: 'user',
          content:
            '<skill name="verify-ui" location="/home/someone/skills/verify-ui/SKILL.md">\nReferences are relative to /home/someone/skills/verify-ui.\n\n```\n</skill>\n```\nSKILL_BODY\n</skill>\n\ncheck the inbox',
          timestamp: 3,
        },
      ],
    })
    const log = await tx.doc(Messages, ROOT_CONVERSATION_ID)
    log.messages.push(
      {
        id: 1,
        at: 5,
        from: branch,
        to: 'user',
        reply: true,
        state: 'answered',
        text: 'Here are some choices',
        questions: [
          {
            kind: 'choice',
            text: 'How should this open?',
            options: [
              { label: 'Inline', detail: 'Keep the list visible', preview: 'diff + SECRET_CODE' },
              { label: 'Dialog', detail: 'Open a separate window', preview: 'OTHER_PREVIEW' },
              { label: 'In', detail: 'Not the same as Inline' },
            ],
          },
          {
            kind: 'multi',
            ref: '2',
            text: 'Where?',
            options: [
              { key: 'a', label: 'CLI, with flags', detail: 'No interactive setup' },
              { key: 'b', label: 'CLI', detail: 'Ask every time' },
              { key: 'c', label: 'Web', detail: 'Show the status' },
            ],
          },
        ],
      },
      {
        id: 2,
        at: 6,
        from: 'user',
        to: branch,
        re: 1,
        reply: false,
        state: 'delivered',
        text: answer,
      },
      {
        id: 3,
        at: 7,
        from: branch,
        to: 'user',
        reply: true,
        state: 'delivered',
        text: 'The filter is in. Try it on the preview.',
        questions: [
          {
            kind: 'choice',
            text: 'Keep the filter box visible?',
            options: [
              { label: 'Keep it', detail: 'Shown above the list', preview: 'diff + SECRET_CODE' },
              { label: 'Hide it' },
            ],
          },
        ],
      },
    )
  }, context)
  const ask = await f.ask(branch, 3)
  await f.h.commit(
    (tx) =>
      tx.appendEntry(branch, {
        kind: 'pi.user',
        data: { device: 'desktop chrome on linux' },
        model: [{ role: 'user', content: 'AFTER_THE_ASK', timestamp: 2 }],
      }),
    context,
  )
  const blockquoted = 'I need it on my phone, too.'
  const curlyQuoted = 'I use it daily.'
  const quotedIntent = `${intent}\n\n> ${blockquoted}\n\nThe user added, “${curlyQuoted}”`
  const rewrite = vi.fn<
    (source: string) => Promise<{ brief: string; quotedInBrief: string[]; question: string }>
  >(async () => ({
    brief,
    question,
    quotedInBrief: [
      words,
      blockquoted,
      curlyQuoted,
      'Implement it in extensions/sample/server.ts',
      'A paraphrase not in the intent.',
    ],
  }))
  expect(
    await gather(
      f.host,
      branch,
      { message: 3, entry: ask.id },
      quotedIntent,
      previewUrl,
      rewrite,
      context,
    ),
  ).toEqual({
    ...blind,
    quotedInBrief: [words, blockquoted, curlyQuoted],
    userInputs: [input, '/skill:verify-ui check the inbox'],
    answeredQuestions: [{ questions: ['How should this open?', 'Where?'], answer }],
  })
  expect(rewrite).toHaveBeenCalledOnce()
  expect(JSON.parse(rewrite.mock.calls[0][0])).toEqual({
    intent: quotedIntent,
    question: {
      text: 'The filter is in. Try it on the preview.',
      questions: [
        {
          text: 'Keep the filter box visible?',
          options: [{ label: 'Keep it', detail: 'Shown above the list' }, { label: 'Hide it' }],
        },
      ],
    },
  })
})

it('starts exactly one fresh child per question on a running preview, and none without a preview', async () => {
  const f = await fixture()
  const [branch, withoutPreview] = [await f.branch(), await f.branch()]
  f.previews.push({ url: previewUrl, conversationId: branch })
  f.faux.setResponses([fauxAssistantMessage(fauxText('No script yet.'))])
  await f.ask(branch, 1, false)
  await f.ask(withoutPreview, 2)
  await f.ask(branch, 3)
  await f.ask(branch, 3)
  await f.settleEvents()
  await until(async () => (await f.script(branch, 3))?.status === 'reported')
  expect(await f.script(branch, 3)).toMatchObject({
    reported: expect.stringContaining('without a walkthrough that passed a replay'),
  })
  expect(f.sent).toMatchObject([
    {
      to: `#${branch}`,
      text: expect.stringContaining('without a walkthrough that passed a replay'),
    },
  ])
  expect(f.children).toHaveLength(1)
  expect(await f.script(branch, 1)).toBeUndefined()
  expect(await f.script(withoutPreview, 2)).toBeUndefined()
  const child = (await f.h.conversation(f.children[0], context))!
  const agent = await child.agent(context)
  expect(agent.tools.map(({ name }) => name).toSorted()).toEqual(['browser', 'showme_save'])
  expect(
    (await child.entries({}, 100, undefined, context)).items.filter(
      ({ kind }) => kind === 'pi.user',
    ),
  ).toMatchObject([{ model: [{ role: 'user', content: JSON.stringify(blind) }] }])
})

it('shows a route only after its replay passed, reports what does not work to the branch, and repairs the same way', async () => {
  const f = await fixture()
  const branch = await f.branch()
  f.previews.push({ url: previewUrl, conversationId: branch })
  const route = [
    { say: 'Open the filter.', do: { label: 'Filter', kind: 'button', action: 'press' } },
  ]
  const fixed = [
    { say: 'Show the filters.', do: { label: 'Show filters', kind: 'button', action: 'press' } },
  ]
  const call = (args: Parameters<typeof fauxToolCall>[1]) =>
    fauxAssistantMessage(fauxToolCall('showme_save', args), { stopReason: 'toolUse' })
  const verifyOf = async () => (await f.script(branch, 1))?.verify
  const verified = (args: { verify: string; ok: boolean; step?: number; reason?: string }) =>
    actions.verified({ conversation: branch, message: 1, ...args }, {
      host: f.host,
    } as ActionContext)
  const saved = { promise: Promise.withResolvers<void>() }
  f.faux.setResponses([
    call({ steps: [{ say: 'Open the filter.', do: { label: 'c12', action: 'press' } }] }),
    ({ messages }) => {
      expect(messages.at(-1)).toMatchObject({
        role: 'toolResult',
        isError: true,
        content: [{ type: 'text', text: expect.stringContaining('visible label') }],
      })
      return call({ steps: route })
    },
    async ({ messages }) => {
      expect(messages.at(-1)).toMatchObject({
        role: 'toolResult',
        content: [{ type: 'text', text: expect.stringContaining('verify=') }],
      })
      saved.promise.resolve()
      await until(async () => (await f.script(branch, 1))?.failed !== undefined)
      return call({ steps: fixed })
    },
    async () => {
      await until(async () => (await f.script(branch, 1))?.status === 'ready')
      return fauxAssistantMessage(fauxText('Verified.'))
    },
  ])
  await f.ask(branch, 1)
  await saved.promise.promise
  const first = (await verifyOf())!
  expect(await f.script(branch, 1)).toMatchObject({ status: 'recording', candidate: route })
  await verified({ verify: first, ok: false, step: 0, reason: 'no control named Filter' })
  expect(await f.script(branch, 1)).toMatchObject({
    status: 'recording',
    failed: { step: 0, reason: 'no control named Filter' },
  })
  expect((await f.script(branch, 1))?.steps).toBeUndefined()
  await until(async () => (await verifyOf()) !== first)
  await expect(verified({ verify: first, ok: true })).rejects.toThrow('not the current one')
  await verified({ verify: (await verifyOf())!, ok: true })
  expect(await f.script(branch, 1)).toEqual({ status: 'ready', previewUrl, steps: fixed })
  await until(async () => !(await f.h.snapshot(LiveDoc, f.children[0], context))?.run)

  f.faux.setResponses([
    call({ found: false, stuck: 'The filter button is gone.' }),
    fauxAssistantMessage(fauxText('Reported.')),
  ])
  const repair = (reason: string) =>
    actions.repair({ conversation: branch, message: 1, step: 0, reason }, {
      host: f.host,
    } as ActionContext)
  expect(await repair('Show filters no longer appears')).toEqual({ started: true })
  expect((await f.script(branch, 1))?.status).toBe('repairing')
  await until(async () => (await f.script(branch, 1))?.status === 'reported')
  expect(await f.script(branch, 1)).toEqual({
    status: 'reported',
    previewUrl,
    reported: 'The filter button is gone.',
  })
  const input = (
    await (await f.h.conversation(f.children[1], context))!.entries({}, 100, undefined, context)
  ).items.find(({ kind }) => kind === 'pi.user')?.model?.[0]
  expect(JSON.parse((input as { content: string }).content)).toEqual({
    ...blind,
    repair: { steps: fixed, step: 0, reason: 'Show filters no longer appears' },
  })
  expect(f.sent.at(-1)).toMatchObject({
    to: `#${branch}`,
    text: expect.stringContaining('The filter button is gone.'),
  })
  expect(f.rewrite).toHaveBeenCalledTimes(1)
})

it('ends a recording as reported, never ready, once ShowMe reports a problem with its route', async () => {
  const f = await fixture()
  const branch = await f.branch()
  f.previews.push({ url: previewUrl, conversationId: branch })
  const route = [
    { say: 'Open the filter.', do: { label: 'Filter', kind: 'button', action: 'press' } },
  ]
  const afterSave = Promise.withResolvers<unknown>()
  f.faux.setResponses([
    fauxAssistantMessage(
      fauxToolCall('showme_save', { steps: route, report: 'The sort menu throws an error.' }),
      { stopReason: 'toolUse' },
    ),
    async () => {
      afterSave.resolve(await f.script(branch, 1))
      return fauxAssistantMessage(fauxText('Reported.'))
    },
  ])
  await f.ask(branch, 1)
  expect(await afterSave.promise).toEqual({
    status: 'reported',
    previewUrl,
    reported: 'The sort menu throws an error.',
  })
  expect(f.sent).toMatchObject([
    { to: `#${branch}`, text: expect.stringContaining('The sort menu throws an error.') },
  ])
})

it('watches a recorded clip through upload, question and delete, and refuses clips it did not record', async () => {
  const f = await fixture()
  const clip = join(f.root, 'recordings', '1797000000000-a', 'page.webm')
  await mkdir(dirname(clip), { recursive: true })
  await writeFile(clip, 'webm bytes')
  const calls: string[] = []
  const server = createServer((request, response) => {
    calls.push(`${request.method} ${request.url}`)
    request.resume()
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'application/json' })
      if (request.url === '/files') response.end(JSON.stringify({ id: 'file-1' }))
      else if (request.url === '/responses')
        response.end(
          JSON.stringify({
            output: [
              { type: 'video_read_call', start_seconds: 0, end_seconds: 2, frames: { fps: 25 } },
              { type: 'message', content: [{ text: 'It flashes at 1.2 s.' }] },
            ],
            usage: { input_tokens: 10_000, output_tokens: 500 },
          }),
        )
      else response.end('{}')
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closes.push(() => new Promise((done) => server.close(() => done())))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const watched = await watch(
    'key',
    recordingIn(f.root, clip),
    'Does it flash?',
    'low',
    undefined,
    base,
  )
  expect(watched).toMatchObject({
    answer: 'It flashes at 1.2 s.',
    cost: 0.1,
    reads: ['0–2 s at 25 fps'],
  })
  expect(calls).toEqual(['POST /files', 'POST /responses', 'DELETE /files/file-1'])
  expect(() => recordingIn(f.root, join(f.root, '.ultimate/settings.json'))).toThrow(
    'Only clips the browser tool recorded',
  )
  expect(() => recordingIn(f.root, join(f.root, 'recordings/../secrets.json'))).toThrow(
    'Only clips the browser tool recorded',
  )
})

async function hangingServer(
  f: { root: string },
  behaviour: Record<string, 'hang' | number>,
  onRequest: Record<string, () => void> = {},
) {
  const clip = join(f.root, 'recordings', '1797000000000-a', 'page.webm')
  await mkdir(dirname(clip), { recursive: true })
  await writeFile(clip, 'webm bytes')
  const calls: string[] = []
  const server = createServer((request, response) => {
    const key = `${request.method} ${request.url}`
    calls.push(key)
    request.resume()
    request.on('end', () => {
      onRequest[key]?.()
      const how = behaviour[key]
      if (how === 'hang') return
      response.writeHead(how ?? 200, { 'content-type': 'application/json' })
      response.end(request.url === '/files' ? JSON.stringify({ id: 'file-1' }) : '{}')
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closes.push(
    () =>
      new Promise((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  )
  return { clip, calls, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

function controlledTimeout(ms: number) {
  const controller = new AbortController()
  const real = AbortSignal.timeout.bind(AbortSignal)
  const spy = vi
    .spyOn(AbortSignal, 'timeout')
    .mockImplementation((requested) => (requested === ms ? controller.signal : real(requested)))
  const expire = () =>
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
  return { spy, expire }
}

it('stops watching when timeoutMs passes and still deletes the uploaded clip', async () => {
  const f = await fixture()
  const timer = controlledTimeout(1234)
  const s = await hangingServer(
    f,
    { 'POST /responses': 'hang' },
    { 'POST /responses': timer.expire },
  )
  await mkdir(join(f.root, '.ultimate'), { recursive: true })
  await writeFile(
    join(f.root, '.ultimate/secrets.json'),
    JSON.stringify({ secrets: { OPENAI_API_KEY: { value: 'key' } } }),
    { mode: 0o600 },
  )
  vi.stubEnv('ULTIMATE_OPENAI_TEST_URL', s.base)
  try {
    await expect(
      watchTool(f.host).execute(
        { path: s.clip, question: 'Does it flash?', timeoutMs: 1234 },
        {} as never,
        {} as never,
      ),
    ).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(timer.spy).toHaveBeenCalledWith(1234)
  } finally {
    vi.unstubAllEnvs()
    timer.spy.mockRestore()
  }
  expect(s.calls).toEqual(['POST /files', 'POST /responses', 'DELETE /files/file-1'])
})

it.each([
  ['fails', 503],
  ['hangs until its timeout', 'hang'],
] as const)('reports the failed question when deleting the clip %s', async (_name, deleting) => {
  const f = await fixture()
  const timer = controlledTimeout(777)
  const s = await hangingServer(
    f,
    { 'POST /responses': 500, 'DELETE /files/file-1': deleting },
    deleting === 'hang' ? { 'DELETE /files/file-1': timer.expire } : {},
  )
  try {
    await expect(
      watch('key', s.clip, 'Does it flash?', 'low', undefined, s.base, 777),
    ).rejects.toThrow('OpenAI video question failed with HTTP 500')
    expect(timer.spy).toHaveBeenCalledWith(777)
  } finally {
    timer.spy.mockRestore()
  }
  expect(s.calls).toEqual(['POST /files', 'POST /responses', 'DELETE /files/file-1'])
})

it("shows a tester's verdict as a card in its owner's conversation, and links the rerun after a fix to it", async () => {
  const f = await fixture()
  const coordinator = await f.branch()
  const tester = await f.h.commit(async (tx) => {
    const anchor = await tx.createTask(SubmitAfter, { draft: { type: 'continue' } } as never, {
      ownership: { kind: 'conversation' },
      conversationId: coordinator,
      background: true,
    })
    return (await tx.createConversation({ ownership: { kind: 'task', taskId: anchor } })).id
  }, context)
  const verdict = verdictTool(f.host)
  let call = 0
  const say = (args: Record<string, unknown>) =>
    verdict.execute(
      {
        finding: 'The heading flips on load.',
        why: 'Seen at 1.7 s.',
        routes: ['Open the conversation'],
        clips: [
          {
            path: join(f.root, 'recordings', '1797000000000-a', 'page.webm'),
            width: 412,
            verdict: args.verdict,
            evidence: [{ from: 1.7, to: 1.74, what: '✓ Final answer, then Ultimate' }],
            unexpected: [],
          },
        ],
        ...args,
      } as never,
      { conversationId: tester, callId: `call-${++call}` } as never,
      context,
    )
  const cards = async () =>
    (
      await (await f.h.conversation(coordinator, context))!.entries({}, 100, undefined, context)
    ).items.filter(({ kind }) => kind === VerdictEntry.kind)
  await say({ verdict: 'hit' })
  await until(async () => (await cards()).length === 1)
  const [hit] = await cards()
  expect(hit.data).toMatchObject({ verdict: 'hit', tester })
  expect(hit.model).toBeUndefined()
  await expect(say({ verdict: 'not_hit', before: 1 })).rejects.toThrow('is not a verdict card')
  await expect(say({ verdict: 'fixed' })).rejects.toThrow('pass before')
  await say({ verdict: 'fixed', before: hit.id })
  await until(async () => (await cards()).length === 2)
  expect((await cards()).find((card) => card.id !== hit.id)?.data).toMatchObject({
    verdict: 'fixed',
    before: {
      entry: hit.id,
      verdict: 'hit',
      clips: [{ width: 412, path: expect.stringContaining('page.webm') }],
    },
  })
  await expect(
    verdict.execute(
      { finding: 'x', verdict: 'hit', why: 'x', clips: [], routes: ['x'] },
      { conversationId: coordinator, callId: 'own' } as never,
      context,
    ),
  ).rejects.toThrow('only a tester a coordinator started')
})
