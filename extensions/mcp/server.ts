import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { map, obj, opt, str, unknown } from '@earendil-works/pi-schema'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import type { JsonObject } from '@earendil-works/pi-durable'
import {
  McpAbortError,
  McpClient,
  McpError,
  McpHttpError,
  McpTimeoutError,
  StdioTransport,
  StreamableHttpTransport,
  toLlmContent,
} from '@earendil-works/pi-mcp'
import type { Tool } from '@earendil-works/pi-mcp'
import { implementAction } from '../../lib/actions.ts'
import { readSecret } from '../../lib/secrets.ts'
import { pace, retryAfter, type Cancel } from '../../lib/timers.shared.ts'
import { readSettings, userSettingsPath } from '../../lib/settings.ts'
import type { ExtensionAction } from '../../server/actions.ts'
import type { ExtensionHost } from '../../server/extensions.ts'
import { ReconnectAction, StatusAction } from './refs.ts'
import type { McpServerStatus } from './refs.ts'
import { ignoring, overshadowed, rebuiltOnOpen } from '../../lib/errors.shared.ts'

export const reloadOnSettings = true
export const pollActions = ['status']

const PROGRESS_RENEWED_CALL_TIMEOUT_MS = 10 * 60_000
const FIRST_RETRY = 5_000
const rateLimited = (error: unknown) => error instanceof McpHttpError && error.status === 429
const LAST_RETRY = 5 * 60_000
const CALL_RETRY_DELAYS_MS = [1_000, 4_000, 10_000]
const DOWN_AFTER = 3
const defaultPort = (url: URL) => url.port || (url.protocol === 'https:' ? '443' : '80')
type SocketError = { code?: unknown; hostname?: unknown; port?: unknown; errors?: unknown }
const refusedAt = (cause: SocketError | undefined, port: string): boolean =>
  cause?.code === 'ECONNREFUSED' &&
  (Array.isArray(cause.errors)
    ? cause.errors.length > 0 && cause.errors.every((each: SocketError) => refusedAt(each, port))
    : String(cause.port) === port)
function neverSent(error: unknown, server: Server) {
  if (!(error instanceof TypeError) || !server.url || server.redirects) return false
  const cause = error.cause as SocketError | undefined
  if (cause?.code === 'ENOTFOUND' || cause?.code === 'EAI_AGAIN')
    return cause.hostname === server.url.hostname
  return refusedAt(cause, defaultPort(server.url))
}
const jittered = (ms: number) => Math.round(ms * (0.5 + Math.random()))
function settledOrAborted(work: Promise<void> | undefined, signal?: AbortSignal) {
  if (!work || !signal) return work
  if (signal.aborted) return undefined
  let stop = () => {}
  const aborted = new Promise<void>((resolve) => {
    stop = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => resolve()
    signal.addEventListener('abort', onAbort, { once: true })
  })
  return Promise.race([work, aborted]).finally(stop)
}

type Entry =
  | { command: string; args: string[]; env: Record<string, string>; cwd?: string }
  | { url: string; headers: Record<string, string> }

type Server = Omit<McpServerStatus, 'tools'> & {
  entry?: Entry
  client?: McpClient
  url?: URL
  redirects?: boolean
  tools: Tool[]
  attempts: number
  failedCalls: number
  cancelRetry?: Cancel
  connectionQueueTail?: Promise<void>
  resolvedSecretsForRedaction: string[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const strings = (value: unknown) =>
  Array.isArray(value) && value.every((v) => typeof v === 'string')
const record = (value: unknown) =>
  isObject(value) && Object.values(value).every((v) => typeof v === 'string')

function entryOf(value: unknown): Entry | string {
  if (!isObject(value)) return 'must be an object'
  if (typeof value.url === 'string') {
    if (value.type === 'sse')
      return 'the legacy SSE transport is not supported; use Streamable HTTP'
    if (value.headers !== undefined && !record(value.headers))
      return 'headers must map names to strings'
    return { url: value.url, headers: (value.headers as Record<string, string>) ?? {} }
  }
  if (typeof value.command !== 'string') return 'needs a command or a url'
  if (value.args !== undefined && !strings(value.args)) return 'args must be a list of strings'
  if (value.env !== undefined && !record(value.env)) return 'env must map names to strings'
  return {
    command: value.command,
    args: (value.args as string[]) ?? [],
    env: (value.env as Record<string, string>) ?? {},
    ...(typeof value.cwd === 'string' ? { cwd: value.cwd } : {}),
  }
}

const SECRET = /\$\{([A-Z][A-Z0-9_]*)\}/g

const placeholders = (entry: Entry) =>
  ('url' in entry
    ? [entry.url, ...Object.values(entry.headers)]
    : [...entry.args, ...Object.values(entry.env)]
  ).flatMap((value) => [...value.matchAll(SECRET)].map(([, name]) => name))

class MissingSecret extends Error {
  secret: string
  constructor(secret: string) {
    super(`Missing secret ${secret}: add it in the Secrets panel (⌘K → Secrets)`)
    this.secret = secret
  }
}

async function expandLiteralSecrets(home: string, value: string, found: string[]) {
  const values = new Map<string, string>()
  for (const [, name] of value.matchAll(SECRET)) {
    const secret = await readSecret(home, name)
    if (secret === undefined) throw new MissingSecret(name)
    values.set(name, secret)
    found.push(secret)
  }
  return value.replace(SECRET, (_token, name: string) => values.get(name)!)
}
const expandAll = async (home: string, values: Record<string, string>, found: string[]) =>
  Object.fromEntries(
    await Promise.all(
      Object.entries(values).map(async ([key, value]) => [
        key,
        await expandLiteralSecrets(home, value, found),
      ]),
    ),
  ) as Record<string, string>

const redact = (server: Server, error: unknown) =>
  server.resolvedSecretsForRedaction.reduce(
    (text, secret) => text.replaceAll(secret, '***'),
    error instanceof Error ? error.message : String(error),
  )

async function configured(host: ExtensionHost) {
  const layers: [McpServerStatus['source'], JsonObject][] = [
    ['user', await readSettings(userSettingsPath(host.userHome))],
    ['project', await host.projectSettings()],
  ]
  const servers = new Map<string, Server>()
  for (const [source, settings] of layers) {
    const entries = settings.mcpServers
    if (entries === undefined) continue
    if (!isObject(entries)) throw new Error(`mcpServers in ${source} settings must be an object`)
    for (const [name, value] of Object.entries(entries)) {
      servers.delete(name)
      if (isObject(value) && value.disabled === true) continue
      const entry = entryOf(value)
      servers.set(name, {
        name,
        source,
        transport: isObject(value) && typeof value.url === 'string' ? 'http' : 'stdio',
        ...(typeof entry === 'string'
          ? { state: 'failed', error: `Invalid entry: ${entry}` }
          : { state: 'connecting', entry }),
        tools: [],
        attempts: 0,
        failedCalls: 0,
        resolvedSecretsForRedaction: [],
      })
    }
  }
  return servers
}

export async function secrets(host: ExtensionHost) {
  const users = new Map<string, Set<string>>()
  for (const server of (await configured(host)).values())
    for (const name of server.entry ? placeholders(server.entry) : [])
      users.set(name, (users.get(name) ?? new Set()).add(server.name))
  return [...users].map(([name, servers]) => ({
    name,
    description: `Used by the MCP server${servers.size > 1 ? 's' : ''} ${[...servers].join(', ')}`,
  }))
}

const HARNESS_RESULT_BYTES = 50 * 1024
const HARNESS_RESULT_LINES = 2000

function listing(server: Server, match: string | undefined) {
  const pattern = match === undefined ? undefined : new RegExp(match.replace(/^\(\?i\)/, ''), 'i')
  const tools = server.tools.filter((tool) => pattern?.test(tool.name) ?? true)
  const head = `${server.name}: ${tools.length} tools${pattern ? ` match ${pattern}` : ''}. Call one with mcp {server, tool, args}.`
  const full = [
    head,
    ...tools.map(
      (tool) =>
        `\n${tool.name}: ${tool.description?.trim() ?? tool.title ?? ''}\n  input: ${JSON.stringify(tool.inputSchema)}`,
    ),
  ].join('\n')
  if (
    Buffer.byteLength(full) <= HARNESS_RESULT_BYTES &&
    full.split('\n').length <= HARNESS_RESULT_LINES
  )
    return full
  return [
    `${head} Their input schemas do not fit in one result: pass match, a regex on tool names, to list fewer with their schemas.`,
    '',
    ...tools.map((tool) => tool.name),
  ].join('\n')
}
const schemaOf = (tool: Tool) => `${tool.name} input: ${JSON.stringify(tool.inputSchema)}`

const NAMES_IN_HINT = 30
const wordsOf = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/)

function toolNames(server: Server, tool: string) {
  if (!server.tools.length) return `${server.name} lists no tools.`
  const prefix = `${tool.split('_')[0]}_`
  const backend = server.tools.filter((entry) => entry.name.startsWith(prefix))
  const guessed = new Set(wordsOf(tool))
  const shared = (name: string) => wordsOf(name).filter((word) => guessed.has(word)).length
  const names = (backend.length ? backend : server.tools)
    .map((entry) => entry.name)
    .toSorted((a, b) => shared(b) - shared(a))
  const more = names.length - NAMES_IN_HINT
  return (
    `${server.name} lists no tool ${tool}. ${backend.length ? `Its ${prefix} tools` : 'Its tools'}: ` +
    names.slice(0, NAMES_IN_HINT).join(', ') +
    (more > 0
      ? `, and ${more} more: mcp {server: "${server.name}"${backend.length ? `, match: "^${prefix}"` : ''}} lists them all.`
      : '.')
  )
}

async function toolHint(server: Server, client: McpClient, tool: string, signal?: AbortSignal) {
  const find = () => server.tools.find((entry) => entry.name === tool)
  const listed = find()
  if (listed) return schemaOf(listed)
  const listedSinceTheGuess = await client.listTools({ signal }).catch(overshadowed)
  if (listedSinceTheGuess && server.client === client) server.tools = listedSinceTheGuess
  const known = find()
  return known ? schemaOf(known) : toolNames(server, tool)
}

const renewTimeoutOnProgress = () => {}
const failure = (text: string) => ({ output: [{ type: 'text' as const, text }], isError: true })

const views = new WeakMap<
  ExtensionHost,
  { status(): McpServerStatus[]; reconnect(name: string): Promise<void> }
>()

export const actions: Record<string, ExtensionAction> = {
  status: implementAction(StatusAction, (_args, { host }) => views.get(host)?.status() ?? []),
  reconnect: implementAction(ReconnectAction, async (args, { host }) => {
    const view = views.get(host)
    const name = isObject(args) ? args.name : undefined
    if (!view || typeof name !== 'string') throw new Error('reconnect: name is required')
    await view.reconnect(name)
    return view.status()
  }),
}

const pauseBeforeResend = (attempt: number, signal?: AbortSignal) =>
  pace(jittered(CALL_RETRY_DELAYS_MS[attempt]), signal)

export default async function mcp(host: ExtensionHost, beforeResend = pauseBeforeResend) {
  const servers = await configured(host)
  let closed = false

  function failedCall(server: Server, text: string) {
    server.failedCalls++
    if (server.failedCalls < DOWN_AFTER) return failure(text)
    const reconnect = server.retryAt
      ? `; it reconnects by itself, next at ${new Date(server.retryAt).toISOString()}`
      : ''
    return failure(
      `MCP server ${server.name} is down: its last ${server.failedCalls} calls failed, the latest with: ${text}\nStop retrying it: report this once and go on without it. Until a call succeeds, each call is tried once, without waiting${reconnect}.`,
    )
  }

  function fail(server: Server, error: string) {
    server.client = undefined
    server.state = 'failed'
    server.error = error
    const delay = Math.min(FIRST_RETRY * 2 ** server.attempts++, LAST_RETRY)
    server.retryAt = Date.now() + delay
    server.cancelRetry = retryAfter(
      delay,
      () => rebuiltOnOpen('open reconnects every configured MCP server', begin(server)),
      { unref: true },
    )
  }

  async function connect(server: Server) {
    server.cancelRetry?.()
    delete server.retryAt
    delete server.error
    delete server.missing
    server.state = 'connecting'
    const entry = server.entry!
    const found: string[] = []
    server.resolvedSecretsForRedaction = found
    const client = new McpClient({
      name: 'ultimate',
      version: '1.0.0',
      roots: [{ uri: pathToFileURL(host.projectRoot).href, name: basename(host.projectRoot) }],
    })
    server.client = client
    client.onClose(() => {
      const activeConnectionDropped =
        !closed && server.client === client && server.state === 'connected'
      if (activeConnectionDropped) fail(server, 'Disconnected')
    })
    let stdio: StdioTransport | undefined
    try {
      if ('url' in entry)
        server.url = new URL(await expandLiteralSecrets(host.userHome, entry.url, found))
      const transport =
        'url' in entry
          ? new StreamableHttpTransport({
              url: server.url!,
              fetch: async (input, init) => {
                const response = await fetch(input, init)
                if (response.redirected) server.redirects = true
                return response
              },
              headers: await expandAll(host.userHome, entry.headers, found),
            })
          : (stdio = new StdioTransport({
              command: entry.command,
              args: await Promise.all(
                entry.args.map((arg) => expandLiteralSecrets(host.userHome, arg, found)),
              ),
              env: await expandAll(host.userHome, entry.env, found),
              cwd: entry.cwd ?? host.projectRoot,
            }))
      await client.connect(transport)
      client.onNotification('notifications/tools/list_changed', () => {
        rebuiltOnOpen(
          'open reconnects MCP servers and lists their tools again',
          client
            .listTools()
            .then((tools) => {
              if (server.client === client) server.tools = tools
            })
            .catch((error: unknown) =>
              console.warn(`MCP ${server.name}: tools/list: ${redact(server, error)}`),
            ),
        )
      })
      const tools = await client.listTools()
      if (closed || server.client !== client) return
      server.tools = tools
      server.state = 'connected'
      server.attempts = 0
    } catch (error) {
      if (closed || server.client !== client) return
      if (error instanceof MissingSecret) server.missing = error.secret
      const stderr = stdio?.stderr.trim().split('\n').at(-1)
      fail(
        server,
        [redact(server, error), stderr && redact(server, stderr)].filter(Boolean).join(': '),
      )
      await close(client)
    }
  }

  async function close(client: McpClient | undefined) {
    try {
      await client?.close()
    } catch (error) {
      console.warn('MCP close', error instanceof Error ? error.message : error)
    }
  }

  function queueSingleConnection(server: Server, work: () => Promise<void>) {
    const next = (server.connectionQueueTail ?? Promise.resolve()).then(work)
    server.connectionQueueTail = next
    rebuiltOnOpen(
      'open reconnects every configured MCP server with a fresh connection queue',
      next.finally(() => {
        if (server.connectionQueueTail === next) delete server.connectionQueueTail
      }),
    )
    return next
  }

  function begin(server: Server) {
    if (closed || !server.entry) return Promise.resolve()
    return server.connectionQueueTail ?? queueSingleConnection(server, () => connect(server))
  }

  function restart(server: Server) {
    if (closed || !server.entry) return Promise.resolve()
    return queueSingleConnection(server, async () => {
      const previous = server.client
      server.client = undefined
      await close(previous)
      server.attempts = 0
      await connect(server)
    })
  }

  views.set(host, {
    status: () =>
      [...servers.values()].map((server) => ({
        name: server.name,
        source: server.source,
        transport: server.transport,
        state: server.state,
        ...(server.state === 'connected' ? { tools: server.tools.length } : {}),
        ...(server.error ? { error: server.error } : {}),
        ...(server.missing ? { missing: server.missing } : {}),
        ...(server.retryAt ? { retryAt: server.retryAt } : {}),
      })),
    async reconnect(name) {
      const server = servers.get(name)
      if (!server) throw new Error(`No MCP server named ${name}`)
      await restart(server)
    },
  })

  let started = false
  host.onOpen(async () => {
    if (started) return
    started = true
    for (const server of servers.values())
      rebuiltOnOpen('open reconnects every configured MCP server', begin(server))
  })
  host.onClose(async () => {
    closed = true
    for (const server of servers.values()) server.cancelRetry?.()
    await Promise.all([...servers.values()].map((server) => close(server.client)))
  })

  const names = [...servers.keys()]
  return defineExtension({
    name: 'mcp',
    tools: names.length
      ? [
          defineTool({
            name: 'mcp',
            description:
              `Use the tools of the configured MCP servers: ${names.join(', ')}. ` +
              "mcp {server} lists a server's tools with their input schemas, or only their names when the schemas are too large; " +
              'match, a regex on tool names, lists only the tools it matches. mcp {server, tool, args} calls one. ' +
              'In codemode, tools.mcp(...) runs many calls and filters their results.',
            parameters: obj({
              server: str({ description: `One of: ${names.join(', ')}` }),
              tool: opt(str({ description: "The tool to call; omit to list the server's tools" })),
              match: opt(
                str({
                  description: 'Without tool: list only the tools whose names match this regex',
                }),
              ),
              args: opt(
                map(unknown(), {
                  description: "The tool's arguments, matching its input schema",
                }),
              ),
            }),
            async execute({ server: name, tool, args, match }, _api, context) {
              const server = servers.get(name)
              if (!server)
                return failure(`No MCP server named ${name}. Configured: ${names.join(', ')}`)
              const signal = context.abortSignal
              const aborted = () => failure(`MCP ${name}/${tool ?? ''} was aborted`)
              const backoff = (attempt: number) =>
                beforeResend(attempt, signal).then(
                  () => true,
                  ignoring(() => !!signal?.aborted),
                )
              let unsent = false
              for (let attempt = 0; ; attempt++) {
                if (signal?.aborted) return aborted()
                if (unsent && server.state === 'failed')
                  await settledOrAborted(begin(server), signal)
                else if (unsent || server.failedCalls < DOWN_AFTER)
                  await settledOrAborted(server.connectionQueueTail, signal)
                if (signal?.aborted) return aborted()
                if (server.state !== 'connected' || !server.client) {
                  if (unsent && attempt < CALL_RETRY_DELAYS_MS.length && (await backoff(attempt)))
                    continue
                  if (signal?.aborted) return aborted()
                  return failedCall(
                    server,
                    `MCP server ${name} is ${server.state}: ${server.error ?? 'not connected'}`,
                  )
                }
                if (!tool) return { output: [{ type: 'text', text: listing(server, match) }] }
                const client = server.client
                try {
                  const result = await client.callTool(tool, args ?? {}, {
                    signal,
                    timeoutMs: PROGRESS_RENEWED_CALL_TIMEOUT_MS,
                    onProgress: renewTimeoutOnProgress,
                  })
                  server.failedCalls = 0
                  const output = toLlmContent(result)
                  if (result.isError !== true) return { output, isError: false }
                  const hint = await toolHint(server, client, tool, signal)
                  return {
                    output: [...output, { type: 'text' as const, text: hint }],
                    isError: true,
                  }
                } catch (error) {
                  if (signal?.aborted) return aborted()
                  unsent = neverSent(error, server)
                  const connectionBroken = !(
                    rateLimited(error) ||
                    error instanceof McpError ||
                    error instanceof McpTimeoutError ||
                    error instanceof McpAbortError
                  )
                  if (connectionBroken && server.client === client)
                    rebuiltOnOpen('open reconnects every configured MCP server', restart(server))
                  const resend =
                    ((rateLimited(error) && !server.redirects) || unsent) &&
                    attempt < CALL_RETRY_DELAYS_MS.length &&
                    server.failedCalls < DOWN_AFTER
                  if (resend && (await backoff(attempt))) continue
                  if (signal?.aborted) return aborted()
                  const message = redact(server, error)
                  const serverAnswered = error instanceof McpError
                  const hint = serverAnswered
                    ? await toolHint(server, client, tool, signal)
                    : undefined
                  const text = `MCP ${name}/${tool} failed: ${message}${hint ? `\n${hint}` : ''}`
                  if (!serverAnswered) return failedCall(server, text)
                  server.failedCalls = 0
                  return failure(text)
                }
              }
            },
          }),
        ]
      : [],
  })
}
