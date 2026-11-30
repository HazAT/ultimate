import { readFile } from 'node:fs/promises'
import { createModels } from '@earendil-works/pi-ai/models'
import { configure, createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { expect, it } from 'vitest'
import type { Agent } from '@earendil-works/pi-durable'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { definitionAgent, parseDefinition } from '../lib/agents.ts'
import automations from '../extensions/automations/server.ts'
import video from '../extensions/video/server.ts'
import { context } from '../server/harness.ts'
import { apis, createTestExtensionHost } from './helpers.ts'

const runtime = {
  getAvailableSnapshot: () => [],
  getModel: () => undefined,
} as unknown as ModelRuntime

// solidcraft #32904: @designer3d listed message but not ask, so it had no tool to ask the user a decision.
it('gives a definition that lists message the ask tool too, and one without message neither', () => {
  const tool = (name: string) => ({ name, description: name })
  const parent = {
    tools: ['read', 'message', 'ask', 'subagent'].map(tool),
    deferred: [],
    callable: [],
    extensions: [],
  } as unknown as Agent
  const tools = (listed?: string[]) =>
    definitionAgent(
      {
        name: 'x',
        description: 'X',
        path: 'x.md',
        instructions: '',
        ...(listed ? { tools: listed } : {}),
      },
      parent,
      runtime,
    ).tools as readonly { name: string }[]
  const names = (listed?: string[]) => tools(listed).map((item) => item.name)
  expect(names(['read', 'message'])).toEqual(['read', 'message', 'ask'])
  expect(names(['read'])).toEqual(['read'])
})

it('loads video when named, keeps automation for coordinators and existing watchers, and denies it to workers', async () => {
  const host = createTestExtensionHost({
    ...apis(),
    resource: (_key, create) => create(),
    onOpen: () => {},
    react: () => {},
  })
  const registry = createRegistry()
  registry.install(automations(host))
  registry.install(video(host))
  const harness = await Harness.open(
    new MemoryStorage(),
    { models: createModels(), registry },
    context,
  )
  try {
    const parent = await (await harness.root(context)).agent(context)
    const roles = [
      ['agents/worker.md', []],
      ['agents/coordinator.md', ['automation']],
      ['agents/ultimate.md', ['automation', 'video_ask']],
      ['agents/watcher.md', ['automation']],
      ['extensions/side-chat/agents/side-chat.md', ['video_ask']],
    ] as const
    for (const [path, expected] of roles) {
      const { model: _model, ...definition } = parseDefinition(await readFile(path, 'utf8'), path)
      const id = await harness.commit(async (tx) => {
        const child = await tx.createConversation({ ownership: { kind: 'ownerless' } })
        const agent = definitionAgent(definition, parent, runtime)
        await configure(tx, child.id, {
          ...agent,
          ...(definition.name === 'watcher' ? { modelTools: { add: [] } } : {}),
        })
        return child.id
      }, context)
      const agent = await (await harness.conversation(id, context))!.agent(context)
      expect(agent.tools.map((tool) => tool.name).toSorted()).toEqual(expected)
    }
  } finally {
    await harness.close(context)
  }
})
