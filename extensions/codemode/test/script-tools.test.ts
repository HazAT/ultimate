import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { obj } from '@earendil-works/pi-schema'
import {
  AgentDoc,
  defineExtension,
  defineTask,
  defineTool,
  ROOT_CONVERSATION_ID,
} from '@earendil-works/pi-durable'
import { CodingTools } from '@earendil-works/pi-durable/tools'
import { prepareHarness } from '../../../server/harness.ts'
import type { OpenHost } from '../../../server/harness.ts'
import { emit } from '../../../server/events.ts'
import { Metadata } from '../../../server/metadata.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import { agentDefinitions } from '../../../lib/agents.ts'
import { idleNeed, openers, removeTemp, temp } from '../../../test/helpers.ts'
import subagents from '../../subagents/server.ts'
import type { SubagentsService } from '../../subagents/api.ts'
import codemode from '../server.ts'

const ctx = BACKGROUND_CONTEXT
const opened: OpenHost[] = []
const directories: string[] = []
afterEach(async () => {
  const closing = opened.splice(0)
  const taken = directories.splice(0)
  for (const host of closing) await host.close()
  for (const path of taken) await removeTemp(path)
})

const anchor = defineTask<null, { phase: 'done' }, null>({
  name: 'script-tools-test.anchor',
  version: 1,
  initial: () => ({ phase: 'done' }),
  phases: {
    done: (_task, runtime, caller) =>
      runtime.commit(
        () => ({ status: 'terminal', outcome: { status: 'completed', result: null } }),
        caller,
      ),
  },
  abort: (_task, runtime, caller) =>
    runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), caller),
})
const scriptOnly = (name: string) =>
  defineTool({
    name,
    description: name,
    parameters: obj({}),
    callers: ['tools'],
    execute: async () => ({ output: [] }),
  })
const definition = (denies: string) =>
  `---\nname: x\ndescription: Test\ntools: [read, codemode]\ndenyTools: [${denies}]\n---\nInstructions\n`

// A long-running subagent kept the script-only tools of its spawn, missing ones its owner gained and keeping ones since denied.
it("gives a child its owner's current script-only tools before each input, minus its definition's denies", async () => {
  const path = await temp('ultimate-script-tools-')
  directories.push(path)
  const prepared = await prepareHarness({
    ultimateRoot: path,
    userHome: path,
    home: join(path, 'state'),
    faux: fauxProvider({ models: [{ id: 'faux-1' }] }),
  })
  let host!: OpenHost
  let service!: SubagentsService
  const resources = new Map<string, unknown>()
  const extensionHost = {
    ...prepared,
    harness: () => host.harness,
    metadata: Metadata,
    projectSettings: async () => ({}),
    implement: (_api: unknown, value: unknown) => {
      service = value as SubagentsService
    },
    need: idleNeed,
    want: () => undefined,
    resource: (key: string, create: () => unknown) => {
      if (!resources.has(key)) resources.set(key, create())
      return resources.get(key)
    },
    extensions: () => [],
    notice: () => {},
    onOpen: openers().onOpen,
    onClose: () => {},
    emit,
  } as unknown as ExtensionHost
  prepared.registry.install(CodingTools)
  prepared.registry.install(defineExtension({ name: 'script-tools-test', tasks: [anchor] }))
  prepared.registry.install(subagents(extensionHost))
  prepared.registry.install(codemode(extensionHost))
  // A child keeps the extension list of its spawn, so the landing below changes an extension it already has.
  prepared.registry.install(defineExtension({ name: 'landed' }))
  host = await prepared.open()
  opened.push(host)
  await mkdir(join(path, 'agents'))
  const file = join(path, 'agents/x.md')
  await writeFile(file, definition('denied'))
  const [spawned] = (await agentDefinitions(extensionHost)).definitions
  const parentAgent = await host.root.agent(ctx)
  const id = await host.harness.commit(async (tx) => {
    const owner = await tx.createTask(anchor, null, {
      ownership: { kind: 'conversation' },
      conversationId: ROOT_CONVERSATION_ID,
      background: true,
    })
    const child = await service.createChild(tx, {
      owner: { kind: 'task', taskId: owner },
      definition: spawned,
      parentAgent,
      modelRuntime: prepared.modelRuntime,
      metadata: Metadata,
      label: 'x',
      title: 'Child',
      excludeTools: ['subagent'],
      excludeExtensions: ['subagents'],
    })
    const tools = (await tx.doc(AgentDoc, child.id)).tools
    if (Array.isArray(tools)) tools.push('gone-tool')
    return child.id
  }, ctx)
  const conversation = (await host.harness.conversation(id, ctx))!
  const callable = async () => (await conversation.agent(ctx)).callable.map((tool) => tool.name)
  const stored = async () => (await host.harness.snapshot(AgentDoc, id, ctx))?.tools
  const send = async (content: string) => {
    prepared.faux!.setResponses([fauxAssistantMessage('Done')])
    await (await conversation.submit({ type: 'input', content }, ctx)).wait(ctx)
  }

  prepared.registry.install(
    defineExtension({ name: 'landed', tools: [scriptOnly('probe'), scriptOnly('denied')] }),
  )
  expect(await callable()).not.toContain('probe')
  await send('First')
  expect(await callable()).toContain('probe')
  expect(await callable()).not.toContain('denied')

  await writeFile(file, definition('denied, probe'))
  await send('Second')
  expect(await callable()).not.toContain('probe')
  expect(await stored()).toContain('gone-tool')
})
