import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { context } from '../../../server/harness.ts'
import { createTestExtensionHost, temp } from '../../../test/helpers.ts'
import { recordingIn } from '../../../lib/watchable.ts'
import { usageLine, watch, watchTool } from '../watch.ts'

const closes: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closes.splice(0)) await close()
})

it.each([
  ['without a Codex login', async () => undefined],
  [
    'when refreshing the Codex login fails',
    async () => {
      throw new Error('refresh token expired')
    },
  ],
])('falls back to the API key %s, asks about the clip, then deletes it', async (_, getAuth) => {
  const root = await temp('ultimate-watch-api-')
  const host = createTestExtensionHost({ userHome: root, modelRuntime: { getAuth } })
  const clip = join(root, 'recordings', '1797000000000-a', 'page.webm')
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
  const ask = async () =>
    watch(host, await recordingIn(root, clip), 'Does it flash?', 'low', undefined, { api: base })
  await expect(ask()).rejects.toThrow('ChatGPT/Codex login in Settings or an OPENAI_API_KEY')
  await mkdir(join(root, '.ultimate'))
  await writeFile(
    join(root, '.ultimate/secrets.json'),
    JSON.stringify({ secrets: { OPENAI_API_KEY: { value: 'key' } } }),
    { mode: 0o600 },
  )
  const watched = await ask()
  expect(watched).toMatchObject({
    answer: 'It flashes at 1.2 s.',
    cost: 0.1,
    reads: ['0–2 s at 25 fps'],
  })
  expect(calls).toEqual(['POST /files', 'POST /responses', 'DELETE /files/file-1'])
  await expect(recordingIn(root, join(root, '.ultimate/settings.json'))).rejects.toThrow(
    'Only browser recordings and composer attachments',
  )
  await expect(recordingIn(root, join(root, 'recordings/../secrets.json'))).rejects.toThrow(
    'Only browser recordings and composer attachments',
  )
})

it('stops watching when timeoutMs runs out and names the fix', async () => {
  const root = await temp('ultimate-watch-timeout-')
  const host = createTestExtensionHost({
    home: root,
    userHome: root,
    modelRuntime: { getAuth: async () => undefined },
  })
  const clip = join(root, 'recordings', '1797000000000-a', 'page.webm')
  await mkdir(dirname(clip), { recursive: true })
  await writeFile(clip, 'webm bytes')
  await mkdir(join(root, '.ultimate'))
  await writeFile(
    join(root, '.ultimate/secrets.json'),
    JSON.stringify({ secrets: { OPENAI_API_KEY: { value: 'key' } } }),
    { mode: 0o600 },
  )
  const server = createServer((request) => request.resume())
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closes.push(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })
  vi.stubEnv(
    'ULTIMATE_OPENAI_TEST_URL',
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  )
  closes.push(async () => void vi.unstubAllEnvs())
  const tool = watchTool(host)
  await expect(
    tool.execute({ path: clip, question: 'Does it flash?', timeoutMs: 50 }, {} as never, context),
  ).rejects.toThrow('watch_video timed out after 50 ms; raise timeoutMs')
})

it('refuses an attachment that links outside the attachments folder', async () => {
  const root = await temp('ultimate-watch-link-')
  await mkdir(join(root, 'attachments', '1797000000000-a'), { recursive: true })
  await writeFile(join(root, 'secret.webm'), 'private')
  const link = join(root, 'attachments', '1797000000000-a', 'clip.webm')
  await symlink(join(root, 'secret.webm'), link)
  await expect(recordingIn(root, link)).rejects.toThrow('outside the recordings and attachments')
})

it.each([undefined, 'session-1'])(
  'uses the ChatGPT plan with MCP session %s to watch an attached clip',
  async (session) => {
    const root = await temp('ultimate-watch-plan-')
    const clip = join(root, 'attachments', '1797000000000-a', 'flash.webm')
    await mkdir(dirname(clip), { recursive: true })
    await writeFile(clip, 'webm bytes')
    const token = `jwt.${Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'account-1' } })).toString('base64url')}.signature`
    const host = createTestExtensionHost({
      userHome: root,
      modelRuntime: {
        getAuth: async (provider: string) =>
          provider === 'openai-codex' ? { auth: { apiKey: token } } : undefined,
      },
    })
    const requests: {
      route: string
      body: unknown
      session?: string
      authorization?: string
      account?: string
    }[] = []
    let round = 0
    let base: string
    const args = { start: 1, end: 2, fps: 25, resolution: 180, audio: true }
    const call = {
      type: 'function_call',
      name: 'video_view',
      call_id: 'call-1',
      arguments: JSON.stringify(args),
    }
    const meta = { duration_seconds: 3, has_audio: true }
    const server = createServer((request, response) => {
      let raw = ''
      request.setEncoding('utf8').on('data', (chunk) => {
        raw += chunk
      })
      request.on('end', () => {
        const body = request.method === 'POST' ? JSON.parse(raw) : raw
        requests.push({
          route: `${request.method} ${request.url}`,
          body,
          session: request.headers['mcp-session-id'] as string | undefined,
          authorization: request.headers.authorization,
          account: request.headers['chatgpt-account-id'] as string | undefined,
        })
        const json = (value: object) =>
          response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
        const sse = (records: object[], headers: Record<string, string> = {}) =>
          response
            .writeHead(200, { 'content-type': 'text/event-stream', ...headers })
            .end(records.map((record) => `data: ${JSON.stringify(record)}\n\n`).join(''))
        if (request.url === '/files') json({ file_id: 'file-1', upload_url: `${base}/blob` })
        else if (request.url === '/blob') response.writeHead(201).end()
        else if (request.url === '/files/file-1/uploaded') json({ status: 'success' })
        else if (request.url === '/ps/mcp') {
          if (body.method === 'initialize')
            sse(
              [{ result: { protocolVersion: '2025-06-18' } }],
              session ? { 'mcp-session-id': session } : {},
            )
          else if (body.method === 'notifications/initialized') response.writeHead(202).end()
          else {
            const { modalities, cursor } = body.params.arguments
            const content: object[] = [
              {
                type: 'text',
                text: JSON.stringify({
                  ...meta,
                  ...(modalities.length && !cursor ? { next_cursor: 'page-2' } : {}),
                }),
              },
            ]
            if (modalities.length)
              content.push(
                {
                  type: 'text',
                  text: cursor ? 'Frame at 1.200 seconds.' : 'Frame at 1.160 seconds.',
                },
                { type: 'image', mimeType: 'image/png', data: cursor ? 'red' : 'blue' },
              )
            if (cursor) content.push({ type: 'audio', mimeType: 'audio/wav', data: 'tone' })
            sse([{ result: { content } }])
          }
        } else if (request.url === '/codex/responses') {
          const events =
            round++ === 0
              ? [{ type: 'response.output_item.done', item: call }]
              : [
                  { type: 'response.output_text.delta', delta: 'It flashes at ' },
                  { type: 'response.output_text.delta', delta: '1.2 s.' },
                ]
          sse(
            [
              ...events,
              {
                type: 'response.completed',
                response: {
                  output: round === 1 ? [call] : [{ type: 'message' }],
                  usage: { input_tokens: 110, output_tokens: 20 },
                },
              },
            ],
            {
              'x-codex-plan-type': 'plus',
              'x-codex-secondary-used-percent': '3',
              'x-codex-secondary-window-minutes': '10080',
            },
          )
        } else response.writeHead(404).end()
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    closes.push(() => new Promise((done) => server.close(() => done())))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const watched = await watch(
      host,
      await recordingIn(root, clip),
      'Does it flash?',
      'low',
      undefined,
      {
        codex: base,
      },
    )
    expect(watched).toMatchObject({
      answer: 'It flashes at 1.2 s.',
      inputTokens: 220,
      outputTokens: 40,
      plan: { type: 'plus', used: 3, weekly: true },
      reads: ['1–2 s at 25 fps'],
    })
    expect(watched).not.toHaveProperty('cost')
    expect(usageLine(watched)).toContain('ChatGPT plan · 220 in / 40 out · 3% of weekly limit used')
    expect(requests.map(({ route }) => route)).toEqual([
      'POST /files',
      'PUT /blob',
      'POST /files/file-1/uploaded',
      'POST /ps/mcp',
      'POST /ps/mcp',
      'POST /ps/mcp',
      'POST /codex/responses',
      'POST /ps/mcp',
      'POST /ps/mcp',
      'POST /codex/responses',
    ])
    expect(requests[0].body).toEqual({ file_name: 'flash.webm', file_size: 10, use_case: 'codex' })
    expect(requests[1]).toMatchObject({
      body: 'webm bytes',
      authorization: undefined,
      account: undefined,
    })
    for (const request of requests.filter(({ route }) => route.startsWith('POST')))
      expect(request).toMatchObject({ authorization: `Bearer ${token}`, account: 'account-1' })
    const rpc = requests.filter(({ route }) => route === 'POST /ps/mcp')
    expect(rpc.map((request) => request.session)).toEqual([
      undefined,
      session,
      session,
      session,
      session,
    ])
    expect(rpc.map(({ body }) => body)).toMatchObject([
      { method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { method: 'notifications/initialized' },
      {
        method: 'tools/call',
        params: {
          name: 'video_understanding.video_view',
          arguments: { source_ref: 'sediment://file-1', modalities: [] },
        },
      },
      {
        method: 'tools/call',
        params: { arguments: { start: 1, end: 2, fps: 25, modalities: ['frames', 'audio'] } },
      },
      { method: 'tools/call', params: { arguments: { cursor: 'page-2' } } },
    ])
    expect(requests[6].body).toMatchObject({
      model: 'gpt-6.3-astra',
      store: false,
      stream: true,
      input: [{ role: 'user', content: [{ text: expect.stringContaining(JSON.stringify(meta)) }] }],
      tools: [{ type: 'function', name: 'video_view' }],
    })
    expect(requests[9].body).toMatchObject({
      input: [
        expect.objectContaining({ role: 'user' }),
        call,
        {
          type: 'function_call_output',
          call_id: call.call_id,
          output: expect.arrayContaining([
            { type: 'input_image', image_url: 'data:image/png;base64,blue' },
            { type: 'input_text', text: 'Frame at 1.200 seconds.' },
            { type: 'input_image', image_url: 'data:image/png;base64,red' },
            { type: 'input_audio', audio_url: 'data:audio/wav;base64,tone' },
          ]),
        },
      ],
    })
  },
)

it('uploads a phone .mov to the API fallback as QuickTime, not WebM', async () => {
  const root = await temp('ultimate-watch-mov-')
  const host = createTestExtensionHost({
    userHome: root,
    modelRuntime: { getAuth: async () => undefined },
  })
  const clip = join(root, 'attachments', '1797000000000-a', 'IMG_0001.MOV')
  await mkdir(dirname(clip), { recursive: true })
  await writeFile(clip, 'mov bytes')
  await mkdir(join(root, '.ultimate'))
  await writeFile(
    join(root, '.ultimate/secrets.json'),
    JSON.stringify({ secrets: { OPENAI_API_KEY: { value: 'key' } } }),
    { mode: 0o600 },
  )
  let uploaded = ''
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      if (request.url === '/files') uploaded = body
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        request.url === '/files'
          ? JSON.stringify({ id: 'file-1' })
          : request.url === '/responses'
            ? JSON.stringify({ output: [{ type: 'message', content: [{ text: '12 cm' }] }] })
            : '{}',
      )
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closes.push(() => new Promise((done) => server.close(() => done())))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  await watch(host, await recordingIn(root, clip), 'How long?', 'low', undefined, { api: base })
  expect(uploaded).toContain('Content-Type: video/quicktime')
})
