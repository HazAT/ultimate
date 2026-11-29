import { render } from '@solidjs/web'
import type { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, vi } from 'vitest'
import { agentNameKey } from '../../web/src/sdk/agent.ts'
import { expectDistinctAgentNames } from './agent-names.ts'

const agents: ReturnType<typeof createAgent>[] = []
let sharedAgentCount: number | undefined
const allowedCollisions = new Set<string>()

vi.mock('@ui-sdk/core/agent', async (original) => {
  const core = await original<typeof import('@ui-sdk/core/agent')>()
  return {
    ...core,
    createAgent: (...args: Parameters<typeof createAgent>) => {
      const agent = core.createAgent(...args)
      agents.push(agent)
      return agent
    },
  }
})

beforeEach(() => {
  sharedAgentCount ??= agents.length
})

export function allowAgentNameCollisions(_reason: string, ...labels: string[]) {
  for (const label of labels) allowedCollisions.add(agentNameKey(label))
}

// ui-sdk's testing reference: jsdom does not implement layout or these browser APIs.
HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true
Element.prototype.getClientRects = () => [] as unknown as DOMRectList
document.elementFromPoint = () => null
HTMLMediaElement.prototype.play = () => Promise.resolve()
HTMLMediaElement.prototype.pause = () => {}
document.elementsFromPoint = () => []
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
document.head.append(
  Object.assign(document.createElement('style'), {
    textContent: '[popover] { display: block !important }',
  }),
)

Object.assign(globalThis, { __UI_SDK_STRICT__: true })

const cleanups: Array<() => void> = []

afterEach(async () => {
  try {
    for (const agent of agents) await expectDistinctAgentNames(agent, allowedCollisions)
  } finally {
    allowedCollisions.clear()
    agents.length = sharedAgentCount ?? 0
    for (const cleanup of cleanups.splice(0).toReversed()) cleanup()
  }
})

export function renderSolid(view: Parameters<typeof render>[0]) {
  const container = document.createElement('div')
  document.body.append(container)
  let dispose: (() => void) | undefined
  cleanups.push(() => {
    try {
      dispose?.()
    } finally {
      container.remove()
    }
  })
  dispose = render(view, container)
  flush()
  return container
}
