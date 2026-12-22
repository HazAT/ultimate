import { expect, it } from 'vitest'
import { calculateCost } from '@earendil-works/pi-ai'
import { modelFromDiscovery } from '@earendil-works/pi-claude-code/src/model-catalog.ts'
import { createClaudeCodeProvider } from '@earendil-works/pi-claude-code/src/provider.ts'
import type { ExtensionHost } from '../../../server/extensions.ts'
import claudeCode from '../server.ts'

type Provider = ReturnType<typeof createClaudeCodeProvider>
type Model = ReturnType<Provider['getModels']>[number]

// The provider outlives a reload of the facet, so the rates must reach one an older load created.
function registeredOver(models: Model[]) {
  const retained = { provider: { ...createClaudeCodeProvider(), getModels: () => models } }
  let registered: Provider | undefined
  claudeCode({
    resource: () => retained,
    onClose: () => {},
    onOpen: () => {},
    modelRuntime: { registerNativeProvider: (provider: Provider) => (registered = provider) },
  } as unknown as ExtensionHost)
  return registered!
}

const discovered = (id: string) =>
  modelFromDiscovery({ value: id, resolvedModel: id, displayName: id, description: '' })

const cost = (model: Model, cacheWrite1h: number) => {
  const usage = {
    input: 84,
    output: 67_589,
    cacheRead: 4_927_863,
    cacheWrite: 181_519,
    cacheWrite1h,
    totalTokens: 5_177_055,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
  calculateCost(model, usage)
  return usage.cost.total
}

const ids = ['claude-opus-5-6', 'claude-sonnet-5-6']
const unpriced = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

// #1552310: Pi 1.10.0's built-in list had neither model, so 73 calls on Opus 5.6 were recorded as $0.00. The catalog it
// saved keeps those zero rates, and a start on a newer Pi restores it before discovery answers.
it.each([
  ['a fresh discovery', ids.map(discovered)],
  ['a catalog Pi 1.10.0 saved', ids.map((id) => ({ ...discovered(id), cost: unpriced }))],
])('prices Opus 5.6 and Sonnet 5.6 at their list price from %s', (_source, models) => {
  const provider = registeredOver(models)
  const [opus, sonnet] = provider.getModels()
  expect(cost(opus, 181_519)).toBeCloseTo(3.7898406, 9)
  expect(cost(opus, 0)).toBeCloseTo(3.2452836, 9)
  expect(cost(sonnet, 181_519)).toBeCloseTo(1.8949203, 9)
  expect(cost(sonnet, 0)).toBeCloseTo(1.6226418, 9)
  expect(provider.getAllModels!()).toEqual([opus, sonnet])
})

it('keeps the rates Pi knows and guesses none for other models', () => {
  const upstreamPriced = {
    ...discovered('claude-opus-5-6'),
    cost: { input: 3, output: 15, cacheRead: 0.1, cacheWrite: 4 },
  }
  const models = [upstreamPriced, discovered('claude-opus-5-5'), discovered('claude-opus-5-7')]
  expect(registeredOver(models).getModels()).toEqual(models)
})
