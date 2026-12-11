import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { McpClient, McpTimeoutError } from '@earendil-works/pi-mcp'
import mcp, { actions, secrets } from '../server.ts'
import { actions as secretActions } from '../../secrets/server.ts'
import { writeSecret } from '../../secrets/store.ts'
import type { McpServerStatus } from '../refs.ts'
import { removeTemp, temp, until, createTestExtensionHost } from '../../../test/helpers.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

const echoTools = [
  {
    name: 'echo',
    description: 'Says it back',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
  },
  {
    name: 'shout',
    description: 'Says it loud',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
]

/** A Streamable HTTP MCP server with `tools` (by default `echo` and `shout`), answering only requests that carry the
 * token. A call with `{text: 'busy'}` is refused with a 429, as a rate-limited gateway does; `shout` without `text` gets
 * invalid params. Like Tool Gateway, it refuses a tool it does not list with an error result. */
let initializes = 0
async function serve(token: string, tools: object[] = echoTools) {
  const server = createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405).end()
      return
    }
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end('{"error":"unauthorized"}')
      return
    }
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => {
      const message = JSON.parse(text)
      if (message.method === 'initialize') initializes++
      const params = message.params ?? {}
      const args = params.arguments ?? {}
      if (message.id === undefined) {
        response.writeHead(202).end()
        return
      }
      if (args.text === 'busy') {
        response.writeHead(429, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: message.id,
            result: { content: [{ type: 'text', text: 'ratelimited' }], isError: true },
          }),
        )
        return
      }
      const refuse = (reason: string) =>
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: message.id,
            result: { content: [{ type: 'text', text: reason }], isError: true },
          }),
        )
      if (
        message.method === 'tools/call' &&
        !tools.some((tool) => (tool as { name: string }).name === params.name)
      ) {
        refuse(
          `Tool "${params.name}" is not exposed by this gateway. Use tools/list to see the currently available operations.`,
        )
        return
      }
      if (params.name === 'shout' && args.text === undefined) {
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: message.id,
            error: { code: -32602, message: 'text is required' },
          }),
        )
        return
      }
      const results: Record<string, unknown> = {
        initialize: {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'echo', version: '1.0.0' },
        },
        'tools/list': { tools },
        'tools/call': {
          content: [{ type: 'text', text: `echo: ${args.text ?? ''}` }],
          isError: args.text === undefined,
        },
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({ jsonrpc: '2.0', id: message.id, result: results[message.method] }),
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
}

it('connects configured servers, lists and calls their tools, and isolates a failing one', async () => {
  const root = await temp()
  cleanup.push(() => removeTemp(root))
  const url = await serve('s3cret')
  await writeSecret(root, 'ECHO_TOKEN', 's3cret')
  await mkdir(join(root, '.ultimate'), { recursive: true })
  await writeFile(
    join(root, '.ultimate/settings.json'),
    JSON.stringify({
      mcpServers: {
        echo: { type: 'http', url, headers: { Authorization: 'Bearer ${ECHO_TOKEN}' } },
        locked: { url },
        broken: { args: ['no command'] },
      },
    }),
  )
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    userHome: root,
    projectRoot: root,
    projectSettings: async () => ({}),
    onOpen: (callback: () => Promise<void>) => void callback(),
    onClose: (callback: () => Promise<void>) => closers.push(callback),
  })
  const [tool] = (await mcp(host)).tools!
  cleanup.push(async () => {
    for (const close of closers) await close()
  })
  const status = () => actions.status(null, { host } as never) as unknown as McpServerStatus[]
  await until(() => status().every((server) => server.state !== 'connecting'))
  expect(status()).toMatchObject([
    { name: 'echo', state: 'connected', tools: 2 },
    { name: 'locked', state: 'failed' },
    { name: 'broken', state: 'failed', error: 'Invalid entry: needs a command or a url' },
  ])
  const run = (args: unknown) =>
    tool.execute(args as never, {} as never, { abortSignal: new AbortController().signal } as never)

  expect(JSON.stringify(await run({ server: 'echo' }))).toContain('echo: Says it back')
  expect(await run({ server: 'echo', tool: 'echo', args: { text: 'hi' } })).toEqual({
    output: [{ type: 'text', text: 'echo: hi' }],
    isError: false,
  })
  const refused = await run({ server: 'echo', tool: 'echo', args: {} })
  expect(refused).toMatchObject({ isError: true })
  expect(JSON.stringify(refused)).toContain('echo input: {\\"type\\":\\"object\\"')
  const shout = await run({ server: 'echo', tool: 'shout', args: { loud: true } })
  expect(shout).toMatchObject({ isError: true })
  expect(JSON.stringify(shout)).toContain('text is required')
  expect(JSON.stringify(shout)).toContain('\\"required\\":[\\"text\\"]')
  const connections = initializes
  expect(await run({ server: 'echo', tool: 'echo', args: { text: 'busy' } })).toMatchObject({
    isError: true,
  })
  expect(await run({ server: 'echo', tool: 'echo', args: { text: 'hi' } })).toMatchObject({
    isError: false,
  })
  expect(initializes).toBe(connections)
  expect(await run({ server: 'locked', tool: 'echo' })).toMatchObject({
    isError: true,
    output: [{ text: expect.stringContaining('MCP server locked is failed') }],
  })
})

it('lists a server too large for one tool result by name, and gives the schemas of the tools a match names', async () => {
  const root = await temp()
  cleanup.push(() => removeTemp(root))
  const tools = Array.from({ length: 200 }, (_, index) => ({
    name: `tool_${index}`,
    description: `Does thing ${index}`,
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'x'.repeat(300) } },
    },
  }))
  const url = await serve('token', tools)
  const shortTools = Array.from({ length: 700 }, (_, index) => ({
    name: `short_${index}`,
    inputSchema: { type: 'object' },
  }))
  const shortUrl = await serve('token', shortTools)
  const headers = { Authorization: 'Bearer token' }
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    userHome: root,
    projectRoot: root,
    projectSettings: async () => ({
      mcpServers: { many: { url, headers }, short: { url: shortUrl, headers } },
    }),
    onOpen: (callback: () => Promise<void>) => void callback(),
    onClose: (callback: () => Promise<void>) => closers.push(callback),
  })
  const [tool] = (await mcp(host)).tools!
  cleanup.push(async () => {
    for (const close of closers) await close()
  })
  const status = () => actions.status(null, { host } as never) as unknown as McpServerStatus[]
  await until(() => status().every((server) => server.state === 'connected'))
  const text = async (args: unknown) => {
    const result = await tool.execute(args as never, {} as never, {} as never)
    return (result.output as { text: string }[])[0].text
  }

  const listing = await text({ server: 'many' })
  expect(Buffer.byteLength(listing)).toBeLessThan(50 * 1024)
  expect(listing).toContain('\ntool_199')
  expect(listing).toContain('match')
  expect(listing).not.toContain('input:')

  const matched = await text({ server: 'many', match: '^TOOL_19\\d$' })
  expect(matched).toContain('tool_199: Does thing 199\n  input: {"type":"object"')
  expect(matched).toContain('tool_190: ')
  expect(matched).not.toContain('tool_1: ')

  const short = await text({ server: 'short' })
  expect(short).toContain('\nshort_699')
  expect(short).not.toContain('input:')
})

it("answers a guessed tool name with the server's real names", async () => {
  const root = await temp()
  cleanup.push(() => removeTemp(root))
  const tool = (name: string) => ({ name, inputSchema: { type: 'object' } })
  const url = await serve('token', [
    tool('gws_docs_read'),
    tool('gws_docs_list_comments'),
    ...Array.from({ length: 40 }, (_, index) => tool(`gws_sheets_${index}`)),
    tool('observe_query'),
  ])
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    userHome: root,
    projectRoot: root,
    projectSettings: async () => ({
      mcpServers: { gateway: { url, headers: { Authorization: 'Bearer token' } } },
    }),
    onOpen: (callback: () => Promise<void>) => void callback(),
    onClose: (callback: () => Promise<void>) => closers.push(callback),
  })
  const [mcpTool] = (await mcp(host)).tools!
  cleanup.push(async () => {
    for (const close of closers) await close()
  })
  const status = () => actions.status(null, { host } as never) as unknown as McpServerStatus[]
  await until(() => status().every((server) => server.state === 'connected'))
  const call = async (name: string) => {
    const result = await mcpTool.execute(
      { server: 'gateway', tool: name, args: {} },
      {} as never,
      {} as never,
    )
    expect(result.isError).toBe(true)
    return (result.output as { text: string }[]).map((part) => part.text)
  }

  const [refusal, hint] = await call('gws_docs_get')
  expect(refusal).toContain('is not exposed by this gateway')
  expect(hint).toMatch(/^gateway lists no tool gws_docs_get\. Its gws_ tools: gws_docs_read, /)
  expect(hint).toContain('gws_docs_list_comments')
  expect(hint).not.toContain('observe_query')
  expect(hint).toContain(', and 12 more: mcp {server: "gateway", match: "^gws_"} lists them all.')
  expect((await call('list_alert_rules'))[1]).toContain('Its tools: ')
})

it('declares each ${NAME} of the configured servers as a secret, missing until it is written', async () => {
  const root = await temp()
  cleanup.push(() => removeTemp(root))
  await mkdir(join(root, '.ultimate'), { recursive: true })
  await writeFile(
    join(root, '.ultimate/settings.json'),
    JSON.stringify({
      mcpServers: {
        executor: {
          url: 'https://example.com/mcp',
          headers: { 'CF-Access-Client-Id': '${CF_ACCESS_CLIENT_ID}' },
        },
      },
    }),
  )
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    userHome: root,
    projectRoot: root,
    projectSettings: async () => ({
      mcpServers: { tool: { command: 'x', env: { KEY: '${CF_ACCESS_CLIENT_ID}' } } },
    }),
    onOpen: (callback: () => Promise<void>) => void callback(),
    onClose: (callback: () => Promise<void>) => closers.push(callback),
    modelRuntime: { getProviderAuthStatus: () => ({ configured: false }) },
  })
  await mcp(host)
  cleanup.push(async () => {
    for (const close of closers) await close()
  })
  const declared = await secrets(host)
  expect(declared).toEqual([
    { name: 'CF_ACCESS_CLIENT_ID', description: 'Used by the MCP servers executor, tool' },
  ])
  const extensions = () => [{ name: 'mcp', enabled: true, server: { secrets: declared } }]
  const list = () => secretActions.list(null, { host: { ...host, extensions } } as never)
  expect(await list()).toMatchObject([
    { name: 'CF_ACCESS_CLIENT_ID', declaredBy: ['mcp'], set: false },
  ])
  const status = () => actions.status(null, { host } as never) as unknown as McpServerStatus[]
  await until(() => status().every((server) => server.state !== 'connecting'))
  expect(status()[0]).toMatchObject({ name: 'executor', missing: 'CF_ACCESS_CLIENT_ID' })

  await writeSecret(root, 'CF_ACCESS_CLIENT_ID', 'id')
  expect(await list()).toMatchObject([{ name: 'CF_ACCESS_CLIENT_ID', set: true }])
})

it('restarts a stdio server whose call timed out, so a hung process does not keep failing', async () => {
  const root = await temp()
  cleanup.push(() => removeTemp(root))
  const script = join(root, 'server.mjs')
  // A minimal stdio server that appends a line to starts.log each time it is spawned.
  await writeFile(
    script,
    `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
appendFileSync(${JSON.stringify(join(root, 'starts.log'))}, 'start\\n')
const results = {
  initialize: (p) => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'hang', version: '1' } }),
  'tools/list': () => ({ tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }),
}
createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line)
  if (message.id === undefined || !results[message.method]) return
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: results[message.method](message.params) }) + '\\n')
})
`,
  )
  await mkdir(join(root, '.ultimate'), { recursive: true })
  await writeFile(
    join(root, '.ultimate/settings.json'),
    JSON.stringify({ mcpServers: { hang: { command: process.execPath, args: [script] } } }),
  )
  const closers: (() => Promise<void>)[] = []
  const host = createTestExtensionHost({
    userHome: root,
    projectRoot: root,
    projectSettings: async () => ({}),
    onOpen: (callback: () => Promise<void>) => void callback(),
    onClose: (callback: () => Promise<void>) => closers.push(callback),
  })
  const [tool] = (await mcp(host)).tools!
  cleanup.push(async () => {
    for (const close of closers) await close()
  })
  const status = () => actions.status(null, { host } as never) as unknown as McpServerStatus[]
  const starts = async () =>
    (await readFile(join(root, 'starts.log'), 'utf8')).split('\n').length - 1
  await until(() => status()[0]?.state === 'connected')
  expect(await starts()).toBe(1)

  // The real limit is 10 minutes without progress; the server never answers tools/call, so time it out at once.
  const timedOut = vi
    .spyOn(McpClient.prototype, 'callTool')
    .mockRejectedValueOnce(new McpTimeoutError(600_000))
  const result = await tool.execute(
    { server: 'hang', tool: 'echo', args: {} },
    {} as never,
    { abortSignal: new AbortController().signal } as never,
  )
  timedOut.mockRestore()
  expect(JSON.stringify(result)).toContain('MCP hang/echo failed')
  await until(async () => (await starts()) === 2 && status()[0]?.state === 'connected')
})
