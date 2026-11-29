import type { createAgent } from '@ui-sdk/solid/agent'
import { expect } from 'vitest'
import { agentNameKey } from '../../web/src/sdk/agent.ts'

type Agent = ReturnType<typeof createAgent>

/** Checks exact live labels, as Ultimate's agent bridge does. Text queries see controls collapsed by snapshot(). */
export async function expectDistinctAgentNames(agent: Agent, allowed = new Set<string>()) {
  const names = new Map<string, string>()
  const clashes: string[] = []
  for (const { label, offPage } of agent.snapshot()) {
    if (label && !offPage) names.set(agentNameKey(label), label)
  }
  for (const [key, label] of names) {
    if (allowed.has(key)) continue
    const found = await agent.query({ text: label })
    if (!Array.isArray(found)) {
      clashes.push(found.error)
      continue
    }
    const exact = found.filter(
      (entry) => !entry.offPage && entry.label && agentNameKey(entry.label) === key,
    )
    if (exact.length > 1)
      clashes.push(
        `"${label}" names ${exact.length} controls: ${exact.map((entry) => entry.ref).join(', ')}`,
      )
  }
  expect(clashes).toEqual([])
}
