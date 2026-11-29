import { render } from '@solidjs/web'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach } from 'vitest'
import { agentNameKey } from '../../web/src/sdk/agent.ts'
import { expectDistinctAgentNames } from './agent-names.ts'

const page = createAgent()
const allowedCollisions = new Set<string>()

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
    await expectDistinctAgentNames(page, allowedCollisions)
  } finally {
    allowedCollisions.clear()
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
