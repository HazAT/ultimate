import { expect, it } from 'vitest'
import type { Agent } from '@earendil-works/pi-durable'
import type { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { definitionAgent } from '../lib/agents.ts'

// solidcraft #32904: @designer3d listed message but not ask, so it had no tool to ask the user a decision.
it('gives a definition that lists message the ask tool too, and one without message neither', () => {
  const tool = (name: string) => ({ name, description: name })
  const parent = {
    tools: ['read', 'message', 'ask', 'subagent'].map(tool),
    deferred: [],
    callable: [],
    extensions: [],
  } as unknown as Agent
  const runtime = {
    getAvailableSnapshot: () => [],
    getModel: () => undefined,
  } as unknown as ModelRuntime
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
