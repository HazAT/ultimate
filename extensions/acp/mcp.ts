import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { Socket } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import {
  awaitWithContext,
  BACKGROUND_CONTEXT,
  withAbortSignal,
} from '@earendil-works/chord/context'
import { ToolResultEntry, ToolTask } from '@earendil-works/pi-durable'
import type { ConversationId, Harness, JsonObject, TaskId, Tx } from '@earendil-works/pi-durable'
import type { ExtensionHost } from '../../server/extensions.ts'
import { connectRpc, RpcError } from './rpc.ts'
import type { Json } from './rpc.ts'
import { appendAssistant, record, settleOpen, str } from './updates.ts'

const excluded = new Set([
  'read',
  'write',
  'edit',
  'bash',
  'grep',
  'find',
  'ls',
  'web_search',
  'web_fetch',
  'subagent',
  'antigravity',
])
export async function offered(
  harness: Harness,
  id: ConversationId,
  context = BACKGROUND_CONTEXT,
  includeDeferred = false,
) {
  const conversation = await harness.conversation(id, context)
  if (!conversation) throw new Error(`Unknown conversation #${id}`)
  const { tools, deferred } = await conversation.agent(context)
  return (includeDeferred ? [...tools, ...deferred] : tools).filter(
    (tool) => !excluded.has(tool.name),
  )
}

const rerun = { type: 'text', text: 'Rerun the tool if needed.' }
const failed = (text: string): Json => ({ isError: true, content: [{ type: 'text', text }, rerun] })
const harnessClosed = (error: unknown) =>
  error instanceof Error && /(?:Harness|Session) is (?:not open|closed)/i.test(error.message)
const interrupted = (name: string, started: boolean): Json => ({
  isError: true,
  content: [
    {
      type: 'text',
      text: `Ultimate tool ${name} was interrupted${started ? ' and may have run; check its effects before rerunning.' : '; it is safe to rerun.'}`,
    },
  ],
})

export async function openMcp(
  host: ExtensionHost,
  id: ConversationId,
  flush: () => Promise<void>,
  admit: (tx: Tx) => Promise<void>,
  shutdown: AbortSignal,
) {
  const directory = await mkdtemp(join(host.home, 'acp-'))
  const path = join(directory, 'mcp')
  const sockets = new Set<Socket>()
  let turn: { stop: AbortController; running: Set<Promise<Json>> } | undefined
  const report = (error: unknown) => host.notice(`ACP MCP: ${String(error)}`)
  const settlement = withAbortSignal(shutdown, BACKGROUND_CONTEXT)

  async function call(params: Json, signal: AbortSignal): Promise<Json> {
    const request = record(params)
    const name = str(request.name)
    let harness: Harness | undefined
    let task: TaskId | undefined
    const context = withAbortSignal(signal, BACKGROUND_CONTEXT)
    try {
      const active = (harness = host.harness())
      const tools = await offered(active, id, context)
      const tool = tools.find((one) => one.name === name)
      if (!tool)
        return failed(
          `Unknown Ultimate tool ${JSON.stringify(name)}. Available: ${tools.map((one) => one.name).join(', ') || '(none)'}.`,
        )
      await flush()
      const callId = randomUUID()
      const taskId = await active.commit(async (tx) => {
        await admit(tx)
        await settleOpen(tx, id)
        const entry = await appendAssistant(
          tx,
          id,
          [
            {
              type: 'toolCall',
              id: callId,
              name,
              arguments: record(request.arguments) as JsonObject,
            },
          ],
          'toolUse',
        )
        return tx.createTask(
          ToolTask,
          { kind: 'model', assistant: entry.id, callId },
          {
            conversationId: id,
            ownership: { kind: 'conversation' },
            abandonOnRestart: true,
          },
        )
      }, context)
      task = taskId
      const {
        state: { outcome },
      } = await active.waitForTask(taskId, context)
      if (outcome.status === 'aborted') return interrupted(name, true)
      const receipt = 'result' in outcome ? outcome.result : undefined
      if (receipt?.kind !== 'model')
        return failed(
          `Ultimate tool ${name} ended without a result (${outcome.status}) and may have run; check its effects before rerunning.`,
        )
      const result = await active.commit(
        (tx) => tx.entry(ToolResultEntry, receipt.entryId),
        context,
      )
      const message = result?.model?.[0]
      if (message?.role !== 'toolResult')
        return failed(`Ultimate tool ${name} ran, but its result was not saved.`)
      const content = message.content.map((block): Json =>
        block.type === 'text'
          ? { type: 'text', text: block.text }
          : { type: 'image', data: block.data, mimeType: block.mimeType },
      )
      if (message.isError) {
        if (!message.content.some((block) => block.type === 'text' && block.text.trim()))
          content.push({
            type: 'text',
            text: `Ultimate tool ${name} reported an error without a message.`,
          })
        content.push(rerun)
      }
      return { isError: message.isError, content }
    } catch (error) {
      if (harness && task !== undefined && signal.aborted) {
        try {
          await awaitWithContext(harness.abortTask(task, BACKGROUND_CONTEXT), settlement)
          await harness.waitForTask(task, settlement)
        } catch (failure) {
          if (!shutdown.aborted && !harnessClosed(failure)) throw failure
        }
      }
      if (signal.aborted || harnessClosed(error)) return interrupted(name, task !== undefined)
      return failed(
        `Ultimate tool ${name} failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  const server = createServer((socket) => {
    sockets.add(socket)
    const disconnected = new AbortController()
    socket.once('close', () => {
      sockets.delete(socket)
      disconnected.abort()
    })
    connectRpc(socket, socket, {
      disconnect: () => socket.destroy(),
      notify() {},
      async request(method, params): Promise<Json> {
        if (method === 'initialize')
          return {
            protocolVersion: str(record(params).protocolVersion),
            capabilities: { tools: {} },
            serverInfo: { name: 'ultimate', version: '1' },
            instructions:
              'Use these tools when you need Ultimate capabilities. If a call is interrupted, check for partial effects before retrying.',
          }
        if (method === 'tools/list')
          return {
            tools: (await offered(host.harness(), id)).map(({ name, description, parameters }) => ({
              name,
              description,
              inputSchema: parameters as Json,
            })),
          }
        if (method === 'tools/call') {
          if (!turn || turn.stop.signal.aborted)
            return failed('Antigravity has no active turn for this Ultimate tool call.')
          const { stop, running } = turn
          const work = call(params, AbortSignal.any([stop.signal, disconnected.signal]))
          running.add(work)
          try {
            return await work
          } finally {
            running.delete(work)
          }
        }
        throw new RpcError(-32601, `${method} is not supported by Ultimate MCP`)
      },
    })
  })
  try {
    await once(server.listen(path), 'listening')
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
  server.on('error', report)
  const endTurn = async () => {
    const active = turn
    if (!active) return
    active.stop.abort()
    await Promise.all(active.running)
    if (turn === active) turn = undefined
  }
  return {
    servers: [
      {
        name: 'ultimate',
        command: process.execPath,
        args: [fileURLToPath(new URL('./mcp-pipe.mjs', import.meta.url)), path],
        env: [],
      },
    ],
    startTurn() {
      turn = { stop: new AbortController(), running: new Set() }
    },
    endTurn,
    async close() {
      await endTurn()
      for (const socket of sockets) socket.destroy()
      const ended = once(server, 'close')
      server.close()
      await ended
      await rm(directory, { recursive: true, force: true })
    },
  }
}
