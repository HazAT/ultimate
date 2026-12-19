import { createAgent } from '@ui-sdk/solid/agent'
import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { SystemInfo } from '../../../../shared/protocol.ts'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { BusyEnter, Shortcuts } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  shortcuts: {} as Shortcuts,
  busyEnter: 'steer' as BusyEnter,
  failNext: false,
  writes: [] as { action: string; args: unknown; source: string | null }[],
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const sources: FakeSource[] = []
  const server = fakeSubscriptions(sources)
  const request = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const action = /^\/api\/extensions\/shortcuts\/actions\/(\w+)$/.exec(path)?.[1]
    if (action === 'list') return Response.json({ result: harness.shortcuts })
    if (action === 'busyEnter') return Response.json({ result: harness.busyEnter })
    if (action === 'setBusyEnter') {
      harness.busyEnter = (
        JSON.parse(init!.body as string) as { args: { value: BusyEnter } }
      ).args.value
      return Response.json({ result: harness.busyEnter })
    }
    if (action) {
      const { args } = JSON.parse(init!.body as string) as {
        args: { id?: string; keys?: null }
      }
      harness.writes.push({
        action,
        args,
        source: new Headers(init!.headers).get(SOURCE_HEADER),
      })
      if (harness.failNext) {
        harness.failNext = false
        return Response.json({ error: 'settings.json is not valid JSON' }, { status: 500 })
      }
      const next = { ...harness.shortcuts }
      if (action === 'set') next[args.id!] = args.keys ?? null
      else if (args.id === undefined) for (const id of Object.keys(next)) delete next[id]
      else delete next[args.id]
      harness.shortcuts = next
      return Response.json({ result: next })
    }
    return server.handle(path, init) ?? Response.json({ ok: true })
  }
  const pageFetch = answerReadsWith(request)
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      sources.push(stream)
      return stream
    },
    fetch: pageFetch,
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    registry: createRegistry(),
    uiState: createUiState(api.updateUi),
    sources,
  }
})

import * as client from '../../../../web/src/sdk/client.ts'
import { useCommands } from '../../../../web/src/sdk/solid.ts'
import { useBusyEnter } from '../../../../web/src/sdk/hooks.ts'
import { Applier, ShortcutsSection } from '../../section.solid.tsx'

const { reads, store } = client
const agent = createAgent()
function refFor(label: string) {
  const matches = agent.snapshot().filter((entry) => !entry.offPage && entry.label === label)
  expect(matches).toHaveLength(1)
  return matches[0].ref
}
const press = async (label: string) => {
  const result = await agent.act({
    steps: [{ ref: refFor(label), action: 'press' }],
  })
  await settle()
  await reads.settledInUse()
  flush()
  return result
}

it('hands the map to core, and turns off, resets and records shortcuts without hover', async ({
  onTestFinished,
}) => {
  harness.shortcuts = { 'ultimate.sidebar': 'mod+shift+s' }
  store.start()
  onTestFinished(() => store.stop())
  ;(client as unknown as { sources: FakeSource[] }).sources[0].open()
  let keysOf: (id: string) => string | undefined = () => undefined
  function Probe() {
    const commands = useCommands()
    keysOf = (id) => commands().find((command) => command.id === id)?.keys
    return null
  }
  const panel = renderSolid(() => (
    <>
      <Applier />
      <Probe />
      <ShortcutsSection />
    </>
  ))
  await reads.settledInUse()
  flush()
  expect(keysOf('ultimate.sidebar')).toBe('mod+shift+s')
  await expectDistinctAgentNames(agent)
  const row = (title: string) => panel.querySelector(`li[aria-label="${title}"]`)!
  expect(row('Toggle the sidebar').textContent).toContain('changed')

  expect((await press('Reset shortcut for Toggle the sidebar')).ok).toBe(true)
  expect(harness.writes.at(-1)).toEqual({
    action: 'reset',
    args: { id: 'ultimate.sidebar' },
    source: 'agent',
  })
  expect(keysOf('ultimate.sidebar')).toBe('mod+b')
  expect(row('Toggle the sidebar').textContent).not.toContain('changed')

  expect((await press('Turn off shortcut for Command palette')).ok).toBe(true)
  expect(harness.writes.at(-1)).toEqual({
    action: 'set',
    args: { id: 'ultimate.palette', keys: null },
    source: 'agent',
  })
  expect(keysOf('ultimate.palette')).toBeUndefined()
  expect(row('Command palette').textContent).toContain('turned off')

  harness.failNext = true
  await press('Turn off shortcut for Toggle the right panel')
  expect(panel.textContent).toContain('settings.json is not valid JSON')
  expect(keysOf('ultimate.panel')).toBe('mod+alt+b')
  expect(row('Toggle the right panel').textContent).not.toContain('turned off')

  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  await press('Record shortcut for Toggle the right panel')
  const recorder = panel.querySelector<HTMLInputElement>(
    'input[aria-label="Recording shortcut for Toggle the right panel"]',
  )!
  expect(document.activeElement).toBe(recorder)
  expect(recorder.placeholder).toBe('press keys on a keyboard')
  const writes = harness.writes.length
  recorder.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: '+',
      code: 'Equal',
      shiftKey: true,
      bubbles: true,
    }),
  )
  flush()
  expect(harness.writes.length).toBe(writes)
  expect(recorder.placeholder).toBe('not usable, try other keys')
  recorder.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      ctrlKey: true,
      bubbles: true,
    }),
  )
  await settle()
  await reads.settledInUse()
  flush()
  expect(harness.writes.at(-1)).toEqual({
    action: 'set',
    args: { id: 'ultimate.panel', keys: 'mod+space' },
    source: 'person',
  })
  expect(keysOf('ultimate.panel')).toBe('mod+space')
  expect(panel.textContent).not.toContain('settings.json is not valid JSON')

  await press('Reset all shortcuts')
  expect(harness.writes.at(-1)?.args).toEqual({})
  expect(keysOf('ultimate.panel')).toBe('mod+alt+b')
  expect(keysOf('ultimate.palette')).toBe('mod+k')
})

it('follows a hand edit of the settings file on an open page, and warns about shared and browser keys', async ({
  onTestFinished,
}) => {
  harness.shortcuts = {}
  store.start()
  onTestFinished(() => store.stop())
  const source = (client as unknown as { sources: FakeSource[] }).sources.at(-1)!
  source.open()
  const system = (loadedAt: string) =>
    ({
      process: { pid: 7, generation: 1, booted: 0 },
      extensions: [{ name: 'shortcuts', enabled: true, server: { loadedAt } }],
    }) as unknown as SystemInfo
  source.send('system', system('first'))
  let keysOf: (id: string) => string | undefined = () => undefined
  function Probe() {
    const commands = useCommands()
    keysOf = (id) => commands().find((command) => command.id === id)?.keys
    return null
  }
  const panel = renderSolid(() => (
    <>
      <Applier />
      <Probe />
      <ShortcutsSection />
    </>
  ))
  await reads.settledInUse()
  flush()
  expect(keysOf('ultimate.sidebar')).toBe('mod+b')

  harness.shortcuts = {
    'ultimate.sidebar': 'mod+k',
    'ultimate.panel': 'mod+w',
  }
  source.send('system', system('second'))
  await settle()
  await reads.settledInUse()
  flush()
  expect(keysOf('ultimate.sidebar')).toBe('mod+k')
  const row = (title: string) => panel.querySelector(`li[aria-label="${title}"]`)!.textContent
  expect(row('Toggle the sidebar')).toContain('is also Command palette: only one of them runs')
  expect(row('Command palette')).toContain('is also Toggle the sidebar')
  expect(row('Toggle the right panel')).toContain('never reaches the page')
})

it('saves what Enter sends mid-run and hands it to every composer', async ({ onTestFinished }) => {
  harness.busyEnter = 'steer'
  store.start()
  onTestFinished(() => store.stop())
  ;(client as unknown as { sources: FakeSource[] }).sources.at(-1)!.open()
  let busyEnter: () => string = () => ''
  function Probe() {
    busyEnter = useBusyEnter()
    return null
  }
  const panel = renderSolid(() => (
    <>
      <Applier />
      <Probe />
      <ShortcutsSection />
    </>
  ))
  await reads.settledInUse()
  flush()
  const choice = (label: string) =>
    [...panel.querySelectorAll<HTMLElement>('[aria-label="Mid-run send behaviour"] button')].find(
      (button) => button.textContent === label,
    )!
  expect(choice('steer').getAttribute('aria-checked')).toBe('true')
  expect(busyEnter()).toBe('steer')
  choice('queue follow-up').click()
  await settle()
  await reads.settledInUse()
  flush()
  expect(harness.busyEnter).toBe('followUp')
  expect(choice('queue follow-up').getAttribute('aria-checked')).toBe('true')
  expect(busyEnter()).toBe('followUp')
})
