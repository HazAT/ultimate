import { createServer } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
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

const vaultTool = { name: 'vault_get', inputSchema: { type: 'object' } }

/** A Streamable HTTP MCP server with `tools` (by default `echo` and `shout`), answering only requests that carry the
 * token. A call with `{text: 'busy'}` is refused with a 429 and a "Wait 0 seconds" hint, as a rate-limited Tool Gateway
 * does, and `{text: 'busy 2'}` only twice; `refused` counts them. `shout` without `text` gets invalid params.
 * `enable_backend` adds `vault_get` to the tools without telling the client, as Tool Gateway's notice comes late. */
let initializes = 0
const refused = new Map<string, number>()
async function serve(token: string, tools: object[] = echoTools) {
  let listed = tools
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
      const busy = /^busy(?: (\d+))?$/.exec(args.text ?? '')
      if (busy && (refused.get(args.text) ?? 0) < Number(busy[1] ?? Infinity)) {
        refused.set(args.text, (refused.get(args.text) ?? 0) + 1)
        response.writeHead(429, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: message.id,
            result: {
              content: [
                { type: 'text', text: 'ratelimited' },
                {
                  type: 'text',
                  text: 'Slack refused this call with a rate limit. Wait 0 seconds.',
                },
              ],
              isError: true,
            },
          }),
        )
        return
      }
      if (params.name === 'enable_backend') listed = [...listed, vaultTool]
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
        'tools/list': { tools: listed },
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
  expect(await run({ server: 'echo', tool: 'echo', args: {} })).toMatchObject({ isError: true })
  const shout = await run({ server: 'echo', tool: 'shout', args: { loud: true } })
  expect(shout).toMatchObject({ isError: true })
  expect(JSON.stringify(shout)).toContain('text is required')
  expect(JSON.stringify(shout)).toContain('\\"required\\":[\\"text\\"]')
  const connections = initializes
  expect(await run({ server: 'echo', tool: 'echo', args: { text: 'busy 2' } })).toEqual({
    output: [{ type: 'text', text: 'echo: busy 2' }],
    isError: false,
  })
  expect(refused.get('busy 2')).toBe(2)
  expect(await run({ server: 'echo', tool: 'echo', args: { text: 'busy' } })).toMatchObject({
    isError: true,
    output: [{ text: expect.stringContaining('Wait 0 seconds') }],
  })
  expect(refused.get('busy')).toBe(3)
  expect(await run({ server: 'echo', tool: 'echo', args: { text: 'hi' } })).toMatchObject({
    isError: false,
  })
  expect(initializes).toBe(connections)

  expect(await run({ server: 'echo', match: 'vault' })).toMatchObject({
    output: [{ text: expect.stringContaining('0 tools') }],
  })
  expect(
    await run({ server: 'echo', tool: 'enable_backend', args: { text: 'vault' } }),
  ).toMatchObject({
    isError: false,
  })
  expect(await run({ server: 'echo', match: 'vault' })).toMatchObject({
    output: [{ text: expect.stringContaining('vault_get: ') }],
  })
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
