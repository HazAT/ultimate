#!/usr/bin/env node
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { connectRpc } from '../../rpc.ts'

const skip = process.argv.includes('--dangerously-skip-permissions')
assert.deepEqual(process.argv.slice(2), skip ? ['acp', '--dangerously-skip-permissions'] : ['acp'])
const sessionId = 'fake-session'
const marker = process.env.FAKE_AGY_CANCELLED
const cancelled = Promise.withResolvers()
let model = 'gemini-pro'
let loaded = false
let permission
let holding
let prompts = 0
let mcp
let afterSync
let tools
async function startMcp([server]) {
  assert.equal(server.name, 'ultimate')
  const child = spawn(server.command, server.args, {
    env: {
      ...process.env,
      ...Object.fromEntries(server.env.map(({ name, value }) => [name, value])),
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  mcp = connectRpc(child.stdout, child.stdin, {
    disconnect: () => child.kill(),
    notify() {},
    async request(method) {
      assert.fail(`Unexpected MCP server request ${method}`)
    },
  })
  await assert.rejects(mcp.request('server/discover', null), { code: -32601 })
  const protocolVersion = '2025-11-25'
  const init = await mcp.request('initialize', { protocolVersion })
  assert.equal(init.protocolVersion, protocolVersion)
  assert.deepEqual(init.capabilities, { tools: {} })
  mcp.notify('notifications/initialized', null)
  ;({ tools } = await mcp.request('tools/list', null))
  mcp.notify('notifications/roots/list_changed', null)
}
const configOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: model,
    options: [
      { value: 'gemini-pro', name: 'Gemini Pro' },
      { value: 'gemini-flash', name: 'Gemini Flash' },
    ],
  },
]
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
const update = (sessionUpdate, fields) =>
  send({ method: 'session/update', params: { sessionId, update: { sessionUpdate, ...fields } } })
const answer = (id, text, usage) => {
  update('agent_message_chunk', { content: { type: 'text', text } })
  send({ id, result: { stopReason: 'end_turn', usage } })
}

const exit = () => process.stdout.write('', () => process.exit(0))
process.on('SIGTERM', () => {
  if (marker) {
    void cancelled.promise.then(exit)
    return
  }
  if (permission !== undefined) {
    assert.ok(process.cwd())
    update('agent_message_chunk', { content: { type: 'text', text: 'Final output before exit.' } })
  }
  exit()
})

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line)
  switch (method) {
    case 'initialize':
      assert.deepEqual(params.clientCapabilities, {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      })
      send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
      break
    case 'session/new':
      assert.equal(params.cwd, process.cwd())
      await startMcp(params.mcpServers)
      send({ id, result: { sessionId, configOptions: configOptions() } })
      break
    case 'session/load':
      assert.equal(params.sessionId, sessionId)
      assert.equal(params.cwd, process.cwd())
      await startMcp(params.mcpServers)
      loaded = true
      update('agent_message_chunk', { content: { type: 'text', text: 'Do not replay this' } })
      send({ id, result: { configOptions: configOptions() } })
      break
    case 'session/set_config_option':
      assert.equal(params.sessionId, sessionId)
      assert.equal(params.configId, 'model')
      model = params.value
      send({ id, result: { configOptions: configOptions() } })
      break
    case 'session/prompt': {
      assert.equal(params.sessionId, sessionId)
      assert.ok(Array.isArray(params.prompt) && params.prompt.length >= 1)
      const texts = []
      const images = []
      for (const block of params.prompt) {
        if (block.type === 'text') {
          assert.deepEqual(Object.keys(block).toSorted(), ['text', 'type'])
          texts.push(block.text)
        } else if (block.type === 'image') {
          assert.deepEqual(Object.keys(block).toSorted(), ['data', 'mimeType', 'type'])
          images.push(block)
        } else assert.fail(`Unexpected prompt block ${JSON.stringify(block)}`)
      }
      const text = texts.join('\n')
      if (text.startsWith('Continue')) assert.equal(loaded, true)
      if (text.includes('with trailing plan')) {
        update('agent_message_chunk', { content: { type: 'text', text: 'Answer before plan.' } })
        update('plan', { entries: [{ status: 'completed', content: 'Finished step' }] })
        send({ id, result: { stopReason: 'end_turn' } })
        break
      }
      if (images.length) {
        answer(id, `Fake ACP (${images.length} image): ${text}`)
        break
      }
      if (text.startsWith('Use Ultimate: ')) {
        assert.equal(skip, true)
        const call = JSON.parse(text.slice('Use Ultimate: '.length))
        assert.equal(tools.find((tool) => tool.name === call.name)?.inputSchema.type, 'object')
        const name = `mcp_ultimate_${call.name}`
        const title = `Run ${name}`
        const toolCallId = 'mcp-1'
        const rawInput = { ...call.arguments, toolSummary: 'Not an MCP argument' }
        update('agent_thought_chunk', { content: { type: 'text', text: 'Ask Ultimate.' } })
        update('tool_call', { toolCallId, name, title, rawInput, status: 'in_progress' })
        send({ id: 'sync', method: 'fs/read_text_file', params: { sessionId, path: '/' } })
        afterSync = async () => {
          const pendingTool = mcp.request('tools/call', {
            ...call,
            _meta: { 'antigravity.google/conversation_id': sessionId, progressToken: 1 },
          })
          if (marker) {
            holding = id
            void pendingTool.catch((error) => {
              throw error
            })
          } else {
            const toolResult = await pendingTool
            update('tool_call_update', { toolCallId, status: 'completed' })
            answer(id, JSON.stringify(toolResult))
          }
        }
        break
      }
      if (skip) {
        prompts++
        if (text === 'Hold until restart') {
          holding = id
          update('agent_message_chunk', { content: { type: 'text', text: 'Waiting for restart.' } })
        } else {
          answer(
            id,
            `Fake ACP turn ${prompts}: ${text}`,
            prompts === 1 ? { totalTokens: 1234 } : undefined,
          )
        }
        break
      }
      if (text !== 'Inspect the file') {
        answer(id, `Fake ACP: ${text}`)
        break
      }
      assert.equal(skip, false)
      update('agent_thought_chunk', { content: { type: 'text', text: 'Ask before reading.' } })
      update('tool_call', {
        toolCallId: 'read-file',
        kind: 'read',
        status: 'in_progress',
        title: 'Read notes.txt',
      })
      permission = id
      send({
        id: 'permission',
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 'read-file', title: 'Read notes.txt' },
          options: [
            { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          ],
        },
      })
      break
    }
    case 'session/cancel':
      if (marker) {
        writeFileSync(marker, 'cancelled')
        cancelled.resolve()
      }
      send({ id: permission ?? holding, result: { stopReason: 'cancelled' } })
      holding = undefined
      break
    case undefined:
      if (id === 'sync') {
        await afterSync()
        break
      }
      assert.equal(id, 'permission')
      if (result.outcome.outcome === 'cancelled') break
      assert.deepEqual(result.outcome, { outcome: 'selected', optionId: 'allow' })
      update('tool_call_update', {
        toolCallId: 'read-file',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'A note' } }],
      })
      answer(permission, `Read with ${model}.`)
      permission = undefined
      break
    default:
      assert.fail(`Unexpected method ${method}`)
  }
}
