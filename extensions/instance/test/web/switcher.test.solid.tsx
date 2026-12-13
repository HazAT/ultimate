import type { ConversationId } from '@earendil-works/pi-durable'
import { createAgent } from '@ui-sdk/solid/agent'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { afterEach, expect, it, vi } from 'vitest'
import type { UiOp } from '../../../../shared/protocol.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

const writes = vi.hoisted(() => [] as UiOp[])
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const uiState = createUiState(async ({ ops }) => {
    writes.push(...ops)
    return { ok: true, rev: 1 }
  })
  return {
    store: createStore(),
    uiState,
    registry: createRegistry(),
    api: { action: vi.fn<() => Promise<number>>().mockResolvedValue(77) },
  }
})

import { api, registry, uiState } from '../../../../web/src/sdk/client.ts'
import { StandingAction } from '../../../subagents/refs.ts'
import { PreviewLink } from '../../link.solid.tsx'
import { Embedded } from '../../overlays.solid.tsx'
import { getShown, polled } from '../../previews.web.ts'
import { Switcher } from '../../switcher.solid.tsx'

const agent = createAgent()
afterEach(() => vi.unstubAllGlobals())

it('keeps the highlighted preview across polls and lets an agent switch to it and back', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  await registry.setLoaders({
    'extensions/subagents/web.solid.tsx': () => import('../../../subagents/web.solid.tsx'),
  })
  uiState.receive({ 'shell.conversation': 12, 'shell.surface': 'system' })
  const refetched = vi.fn<() => void>()
  const previews = [
    {
      id: 'a',
      url: 'http://127.0.0.1:41234',
      conversationId: 12 as ConversationId,
      running: true,
    },
    {
      id: 'b',
      url: 'http://127.0.0.1:41235',
      conversationId: 13 as ConversationId,
      running: false,
    },
  ]
  polled(previews, refetched)
  const container = renderSolid(() => <Switcher />)
  flush()
  const trigger = container.querySelector('[aria-label="Switch to a preview"]')
  expect(trigger?.textContent).toBe('1 preview')
  const menu = agent.snapshot().find((item) => item.label === 'Switch to a preview')
  const opened = await agent.act({ steps: [{ ref: menu!.ref, action: 'setOpen', args: [true] }] })
  expect(opened.ok).toBe(true)
  const content = container.querySelector('[role="menu"]')!
  for (const key of ['Home', 'ArrowDown']) {
    content.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
    flush()
  }
  await settle()
  const highlighted = () => content.querySelector('[data-instance="a"][data-highlighted]')
  const row = highlighted()
  expect(row?.textContent).toContain('#12')
  polled(
    previews.map((preview) => ({ ...preview })),
    refetched,
  )
  flush()
  await settle()
  expect(highlighted()).toBe(row)
  const shown = await agent.act({ steps: [{ ref: menu!.ref, action: 'press', args: ['#12'] }] })
  expect(shown.ok).toBe(true)
  flush()
  await settle()
  expect(refetched).toHaveBeenCalledOnce()
  expect(getShown()?.preview.id).toBe('a')
  expect(trigger?.textContent).toBe('#12 · :41234')
  const back = await agent.act({
    steps: [{ ref: menu!.ref, action: 'press', args: ['This project'] }],
  })
  expect(back.ok).toBe(true)
  flush()
  expect(getShown()).toBeUndefined()
  await uiState.flush()
  expect(api.action).toHaveBeenCalledWith(StandingAction, { name: 'ultimate' })
  expect(writes).toMatchObject([
    { key: 'shell.conversation', value: 77, who: 'agent' },
    { key: 'shell.surface', value: 'agent', who: 'agent' },
  ])
})

it('frames the tailnet URL from the switcher or a root link, and leaves local-only previews unavailable', async () => {
  vi.stubGlobal('location', new URL('https://host.example.ts.net:4747/'))
  const preview = {
    id: 'remote',
    url: 'http://127.0.0.1:41234',
    tailnet: 'https://host.example.ts.net:42000',
    conversationId: 12 as ConversationId,
    running: true,
  }
  const local = {
    id: 'local',
    url: 'http://127.0.0.1:41235',
    conversationId: 13 as ConversationId,
    running: true,
  }
  polled([preview, local], () => {})
  const container = renderSolid(() => (
    <>
      <Switcher />
      <Embedded />
      <PreviewLink href={`${preview.url}/?conversation=2`} core={null}>
        Preview conversation
      </PreviewLink>
      <PreviewLink href={local.url} core={null}>
        Local preview
      </PreviewLink>
    </>
  ))
  const trigger = container.querySelector('[aria-label="Switch to a preview"]')
  expect(trigger?.textContent).toBe('1 preview')
  const fromMenu = await agent.act({
    steps: [
      { ref: 'Switch to a preview', action: 'setOpen', args: [true] },
      { ref: 'Switch to a preview', action: 'press', args: ['#12'] },
    ],
  })
  expect(fromMenu.ok).toBe(true)
  flush()
  const frameSrc = () => container.querySelector('iframe')?.getAttribute('src')
  expect(frameSrc()).toBe(preview.tailnet)
  expect(trigger?.textContent).toBe('#12 · :42000')
  const fromLink = await agent.act({ steps: [{ ref: 'Preview conversation', action: 'press' }] })
  expect(fromLink.ok).toBe(true)
  flush()
  expect(frameSrc()).toBe(`${preview.tailnet}/?conversation=2`)
  expect(container.querySelector('[title="Only on this machine"]')?.textContent).toBe(
    'Local preview',
  )
})
