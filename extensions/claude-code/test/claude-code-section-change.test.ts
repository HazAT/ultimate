import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { createInterface } from 'node:readline'
import { afterEach, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript'
import {
  closeClaudeProcesses,
  discoverClaudeModels,
  useSpawn,
} from '@earendil-works/pi-claude-code/src/claude-cli.ts'
import { modelFromDiscovery } from '@earendil-works/pi-claude-code/src/model-catalog.ts'
import { streamClaudeCode } from '@earendil-works/pi-claude-code/src/stream.ts'

type Spawn = Parameters<typeof useSpawn>[0]
type Launch = { systemPrompt: string; tools: unknown }

const env = {
  PI_CLAUDE_CODE_COMMAND: process.execPath,
  ANTHROPIC_API_KEY: '',
  ANTHROPIC_AUTH_TOKEN: '',
  ANTHROPIC_BASE_URL: '',
}

// Answers the login check, the model catalog and each turn, and records what a turn starts Claude Code with: the
// system prompt and the tools, which are the start of the cached prefix.
function fakeClaudeCode(resolvedModel: string) {
  const launches: Launch[] = []
  useSpawn(((_command: string, args: string[]) => {
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr: new PassThrough(),
      // No real pid: cleanup must never signal a process group from a fake child.
      pid: undefined,
      exitCode: null as number | null,
      signalCode: null,
    })
    const send = (line: object) => stdout.write(`${JSON.stringify(line)}\n`)
    const exit = () => {
      if (child.exitCode !== null) return
      child.exitCode = 0
      stdout.end()
      child.emit('exit', 0, null)
    }
    if (args.includes('status')) {
      send({ loggedIn: true, subscriptionType: 'max' })
      stdout.end()
      stdout.once('end', exit)
      return child
    }
    // Without a pid the provider kills a child once it emits 'spawn'; this child exits at that point instead.
    child.on('newListener', (event) => {
      if (event === 'spawn') queueMicrotask(exit)
    })
    const file = (flag: string) => readFileSync(args[args.indexOf(flag) + 1], 'utf8')
    if (args.includes('--system-prompt-file')) {
      const settings = JSON.parse(file('--settings'))
      launches.push({
        systemPrompt: file('--system-prompt-file'),
        tools: JSON.parse(settings.env.CLAUDE_CODE_EXTRA_BODY).tools,
      })
    }
    const input = createInterface({ input: stdin })
    input.on('close', exit)
    input.on('line', (line) => {
      const frame = JSON.parse(line)
      if (frame.type === 'control_request') {
        const row = { value: resolvedModel, resolvedModel, displayName: 'Model', description: '' }
        const response = {
          models: [{ ...row, supportsAdaptiveThinking: true, supportsEffort: true }],
        }
        send({
          type: 'control_response',
          response: { request_id: frame.request_id, subtype: 'success', response },
        })
      }
      if (frame.type !== 'user') return
      if (frame.shouldQuery === false) {
        send({ type: 'result', subtype: 'success', num_turns: 0 })
        return
      }
      const usage = { input_tokens: 1, output_tokens: 1 }
      const content = [{ type: 'text', text: 'Done.' }]
      send({
        type: 'assistant',
        message: { role: 'assistant', content, stop_reason: 'end_turn', usage },
      })
      send({ type: 'stream_event', event: { type: 'message_stop' } })
      send({
        type: 'result',
        subtype: 'success',
        is_error: false,
        num_turns: 1,
        usage,
        user_message_uuids: [frame.uuid],
      })
    })
    return child
  }) as unknown as Spawn)
  return launches
}

afterEach(() => closeClaudeProcesses())

const before: Message[] = [
  {
    role: 'system',
    content: '',
    sections: { identity: 'You are Ultimate.', job: 'Job A' },
    toolsAdded: [
      { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: {} } },
    ],
    timestamp: 0,
  },
  { role: 'user', content: 'Hi', timestamp: 0 },
]

// #1315662/1559509: Pi's built-in list lacked both 5.6 models, so discovery marked them unable to take a system change
// mid-conversation. Each change was merged into the system prompt, rewriting 200-378k cached tokens in 6 of 6 calls.
it.each(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-opus-5-5'])(
  'keeps the system prompt and tools of the first turn when a section changes on %s',
  async (id) => {
    const launches = fakeClaudeCode(id)
    const [discovered] = await discoverClaudeModels(env)
    const model = modelFromDiscovery(discovered)
    expect(model.id).toBe(id)
    const turn = async (messages: Message[]) => {
      const answer = await streamClaudeCode(model, normalizeContext({ messages }), {
        env,
      }).result()
      expect(answer.errorMessage).toBeUndefined()
      return answer
    }

    const answer = await turn(before)
    await turn([
      ...before,
      answer,
      { role: 'system', content: '', sections: { job: 'Job B' }, timestamp: 0 },
      { role: 'user', content: 'Next', timestamp: 0 },
    ])

    expect(launches).toHaveLength(2)
    expect(launches[0].systemPrompt).toContain('Job A')
    expect(launches[1]).toEqual(launches[0])
  },
)
