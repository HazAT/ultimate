import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { UiUpdateRequest } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { Button } from '../../../../web/src/components/ui/button.solid.tsx'
import { windows } from '../../layout.web.ts'
import { System } from '../../surface.solid.tsx'
import { SystemTab, SYSTEM_TAB_KEY } from '../../ui.solid.tsx'

const harness = vi.hoisted(() => ({
  writes: [] as { key: string; value: unknown; source: string | null }[],
  reads: [] as { path: string; args: { args?: Record<string, unknown> } }[],
  sources: [] as FakeSource[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path === '/api/ui') {
      const { ops } = JSON.parse(init!.body as string) as UiUpdateRequest
      for (const { key, value } of ops)
        harness.writes.push({ key, value, source: new Headers(init?.headers).get(SOURCE_HEADER) })
      return Response.json({ ok: true, rev: harness.writes.length })
    }
    if (path.includes('/system/actions/'))
      harness.reads.push({ path, args: JSON.parse((init?.body as string | undefined) ?? '{}') })
    if (path.endsWith('/system/actions/lanes')) {
      const now = Date.now()
      const start = new Date(now - 60_000).toISOString()
      return Response.json({
        result: {
          now: new Date(now).toISOString(),
          links: [],
          lanes: [
            {
              conversation: 8,
              kind: 'standing',
              agent: 'ultimate',
              runs: [
                {
                  start,
                  calls: [
                    { at: start, ms: 10, kind: 'tool', name: 'read', ok: true, trace: 'call-1' },
                  ],
                },
              ],
            },
          ],
        },
      })
    }
    if (path.endsWith('/system/actions/stream'))
      return Response.json({
        result: {
          rows: [
            {
              id: 'no-trace',
              at: new Date().toISOString(),
              kind: 'event',
              name: 'Missing trace',
              ok: true,
              summary: 'Event without details',
            },
          ],
          head: 'first',
        },
      })
    return server.handle(path, init) ?? Response.json({ result: undefined })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const server = fakeSubscriptions(harness.sources)
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    fetch: pageFetch,
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    api,
    store,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(api.updateUi),
  }
})

import { registry, store, uiState } from '../../../../web/src/sdk/client.ts'
import { escapeHeld, registerShortcut } from '../../../../web/src/sdk/shortcuts.ts'
import { ExtensionName, provide, useExtensionUiState } from '../../../../web/src/sdk/solid.ts'

const agent = createAgent()

function ExampleTab() {
  const [, setTab] = useExtensionUiState('tab', 'default')
  return (
    <main data-example>
      <Button onClick={() => setTab('detail')}>Show example details</Button>
    </main>
  )
}

it('attributes System tab writes to the provider and all interactions to the agent', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  await registry.setLoaders({
    'extensions/example/web.solid.tsx': async () => ({
      default: {
        provides: [
          provide(SystemTab, () => () => ({
            id: 'example',
            title: 'Example',
            component: ExampleTab,
          })),
        ],
      },
    }),
  })
  const page = renderSolid(() => (
    <ExtensionName value="system">
      <System />
    </ExtensionName>
  ))
  await settle()
  flush()
  expect(page.querySelector('[data-lane="8"]')).not.toBeNull()
  await settle()
  flush()
  const noTrace = page.querySelector<HTMLButtonElement>(
    '[aria-label="Missing trace · event or call no-trace"]',
  )!
  expect(noTrace.disabled).toBe(true)
  noTrace.focus()
  expect(document.activeElement).not.toBe(noTrace)
  expect(
    agent.snapshot().find((entry) => entry.label === 'Missing trace · event or call no-trace'),
  ).toMatchObject({ disabled: true, open: false, actions: [] })
  const choose = async (label: string, value: string) => {
    const control = agent.snapshot().find((entry) => !entry.offPage && entry.label === label)
    const result = await agent.act({
      steps: [{ ref: control!.ref, action: 'setValue', args: [value] }],
    })
    expect(result).toMatchObject({ ok: true })
    await uiState.flush()
    flush()
  }
  await choose('System view', 'Example')
  expect(agent.snapshot().find((entry) => entry.label === 'System view')).toMatchObject({
    component: 'tabs',
    value: 'example',
  })
  expect(page.querySelector('[data-example]')).not.toBeNull()
  expect(page.querySelector('[data-lane]')).toBeNull()
  const result = await agent.act({ steps: [{ ref: 'Show example details', action: 'press' }] })
  expect(result.ok).toBe(true)
  await uiState.flush()
  flush()
  expect(page.querySelector('[data-example]')).not.toBeNull()
  await choose('System view', 'agents')
  await choose('Agent timeline window', '2h')
  expect(harness.writes).toEqual([
    { key: SYSTEM_TAB_KEY, source: 'agent', value: 'example' },
    { key: 'ext.example.tab', source: 'agent', value: 'detail' },
    { key: SYSTEM_TAB_KEY, source: 'agent', value: 'agents' },
    { key: 'ext.system.window', source: 'agent', value: '2h' },
  ])
})

it('zooms lanes and events to the dragged range, and Escape cancels a drag without reaching shortcuts', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  harness.sources.at(-1)!.open()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  Element.prototype.setPointerCapture = () => {}
  const page = renderSolid(() => (
    <ExtensionName value="system">
      <System />
    </ExtensionName>
  ))
  await settle()
  flush()
  const timeline = page.querySelector<HTMLElement>('[data-lane="8"] [data-timeline]')!
  timeline.getBoundingClientRect = () => new DOMRect(100, 0, 1000, 28)
  const pointer = (type: string, clientX: number, target: Element = timeline) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        pointerId: 1,
        pointerType: 'mouse',
        clientX,
      }),
    )
  let stopped = 0
  onTestFinished(registerShortcut('escape', () => void stopped++, { description: 'Stop the run' }))
  const escape = () => {
    for (const type of ['keydown', 'keyup'])
      document.body.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', bubbles: true }))
  }

  pointer('pointerdown', 300)
  pointer('pointermove', 500)
  flush()
  expect(page.querySelector('[data-brush-selection]')).not.toBeNull()
  expect(escapeHeld()).toBe(true)
  escape()
  flush()
  expect(page.querySelector('[data-brush-selection]')).toBeNull()
  expect(escapeHeld()).toBe(false)
  expect(stopped).toBe(0)
  pointer('pointerup', 500)
  await uiState.flush()
  expect(harness.writes.filter((write) => write.key === 'ext.system.zoom')).toEqual([])

  pointer('pointerdown', 300, page.querySelector('[aria-label^="Show only #8"]')!)
  pointer('pointermove', 600)
  flush()
  expect(page.querySelector('[data-brush-selection]')).toBeNull()
  pointer('pointerup', 600)

  const window = agent.snapshot().find((entry) => entry.label === 'Agent timeline window')!.value
  harness.reads.length = 0
  pointer('pointerdown', 600)
  pointer('pointermove', 1100)
  pointer('pointerup', 1100)
  await uiState.flush()
  await settle()
  flush()
  const [zoom] = harness.writes.filter((write) => write.key === 'ext.system.zoom')
  expect(zoom).toMatchObject({ source: 'person' })
  const { since, until } = zoom.value as { since: string; until: string }
  expect(Date.parse(until) - Date.parse(since)).toBe(windows[window as keyof typeof windows].ms / 2)
  const lanes = harness.reads.find((read) => read.path.endsWith('/lanes'))
  const stream = harness.reads.find((read) => read.path.endsWith('/stream'))
  expect(lanes?.args.args).toMatchObject({ since, until })
  expect(stream?.args.args).toMatchObject({ since, until })
  expect(page.querySelector('[aria-label="Clear the zoom"]')).not.toBeNull()
})
