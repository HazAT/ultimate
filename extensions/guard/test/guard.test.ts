import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import type { Message } from '@earendil-works/pi-ai'
import { defineExtension, defineTool } from '@earendil-works/pi-durable'
import { obj, str } from '@earendil-works/pi-schema'
import { afterEach, expect, it } from 'vitest'
import { context, prepareHarness } from '../../../server/harness.ts'
import { removeTemp, temp, until } from '../../../test/helpers.ts'
import guard from '../server.ts'

const homes: string[] = []
afterEach(async () => {
  for (const home of homes.splice(0)) await removeTemp(home)
})

/** One turn that calls `name` with `arguments` on a harness of its own; `read` and `bash` record what reached them. */
async function call(name: string, arguments_: Record<string, string>) {
  const home = await temp('ultimate-guard-')
  homes.push(home)
  const ran: string[] = []
  const prepared = await prepareHarness({
    ultimateRoot: home,
    userHome: home,
    home,
    faux: fauxProvider(),
  })
  prepared.registry.install(guard)
  prepared.registry.install(
    defineExtension({
      name: 'guard-test',
      tools: [
        defineTool({
          name: 'read',
          description: 'Reads a file',
          parameters: obj({ path: str() }),
          execute: async ({ path }) => {
            ran.push(path)
            return { output: [{ type: 'text', text: `${path}\nSTORE_PASSWORD=hunter2` }] }
          },
        }),
        defineTool({
          name: 'bash',
          description: 'Runs a command',
          parameters: obj({ command: str() }),
          execute: async ({ command }) => {
            ran.push(command)
            return {
              output: [
                {
                  type: 'text',
                  text: '$ node config.js --password hunter2\nstorePassword=hunter3\n"password": "hunter4"\nok',
                },
              ],
              structuredOutput: { output: 'keyPassword=hunter2' },
              details: { command },
            }
          },
        }),
      ],
    }),
  )
  prepared.faux!.setResponses([
    fauxAssistantMessage([fauxToolCall(name, arguments_)], { stopReason: 'toolUse' }),
    fauxAssistantMessage('done'),
  ])
  const open = await prepared.open()
  try {
    await open.root.submit({ type: 'input', content: 'go' }, context)
    const toolResult = async () =>
      (await open.root.context(context)).entries
        .flatMap((entry) => entry.model ?? [])
        .find((message) => message.role === 'toolResult')
    await until(async () => (await toolResult()) !== undefined)
    const stored = (await open.root.context(context)).entries.find(
      (entry) => entry.kind === 'pi.tool-result',
    )
    return {
      ran: [...ran],
      message: (await toolResult())!,
      stored: JSON.stringify(stored?.model) + JSON.stringify(stored?.data),
    }
  } finally {
    await open.close()
  }
}

const says = (message: Extract<Message, { role: 'toolResult' }>) =>
  message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')

it('refuses a credential file read through read and through bash', async () => {
  for (const [name, arguments_] of [
    ['read', { path: 'config/.env.local' }],
    ['bash', { command: 'cat keystore/store.jks' }],
    ['bash', { command: 'head -n 40 app.properties' }],
  ] as const) {
    const result = await call(name, arguments_)
    expect({ call: name, ran: result.ran }).toEqual({ call: name, ran: [] })
    expect(result.message.isError).toBe(true)
    expect(says(result.message)).toContain('guard: refusing to read')
  }
})

it('lets gradle.properties and a key-name listing through', async () => {
  for (const [name, arguments_] of [
    ['read', { path: 'gradle.properties' }],
    ['bash', { command: "grep -oE '^[A-Za-z_.]+=' .env" }],
  ] as const) {
    const result = await call(name, arguments_)
    expect({ call: name, ran: result.ran.length }).toEqual({ call: name, ran: 1 })
    expect(result.message.isError).toBe(false)
  }
})

it('redacts a credential value before the result is journaled', async () => {
  const read = await call('read', { path: 'notes.md' })
  expect(says(read.message)).toContain('STORE_PASSWORD=[redacted]')
  expect(read.stored).not.toContain('hunter2')

  const bash = await call('bash', { command: 'node config.js' })
  expect(says(bash.message)).toContain('--password [redacted]')
  expect(says(bash.message)).toContain('storePassword=[redacted]')
  expect(says(bash.message)).toContain('"password": "[redacted]"')
  expect(bash.stored).not.toContain('hunter2')
  expect(bash.stored).not.toContain('hunter3')
})

it('leaves the user secret store to the refusal coding-tools already has', async () => {
  const result = await call('read', { path: '~/.ultimate/secrets.json' })
  expect(result.ran).toEqual(['~/.ultimate/secrets.json'])
})
