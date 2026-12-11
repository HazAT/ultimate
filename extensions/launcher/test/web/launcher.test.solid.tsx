import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { RunningProject } from '../../../projects/refs.ts'
import type { LaunchedInstance, StoppedProject } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  projects: [] as RunningProject[],
  stopped: [] as StoppedProject[],
  actions: [] as { name: string; args: unknown; source: string | null }[],
  fail: new Map<string, string>(),
  launched: undefined as LaunchedInstance | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const subscriptions = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const match = /^\/api\/extensions\/(projects|launcher)\/actions\/(\w+)$/.exec(path)
    if (!match) return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    const [, extension, name] = match
    if (extension === 'projects')
      return Response.json({ result: name === 'list' ? harness.projects : { pinned: true } })
    const { args } = JSON.parse(init!.body as string) as { args: unknown }
    if (name === 'config')
      return Response.json({
        result: {
          projectsDir: '/home/user/Projects',
          driver: 'detached',
          allowRemote: false,
          machines: [{ name: 'desk', current: true }],
        },
      })
    if (name === 'stopped') return Response.json({ result: harness.stopped })
    harness.actions.push({
      name,
      args,
      source: new Headers(init?.headers).get('x-ultimate-source'),
    })
    const failure = harness.fail.get(name)
    if (failure) return Response.json({ error: failure }, { status: 500 })
    if (name === 'stop') return Response.json({ result: { stopped: true, name: 'my-app' } })
    if (name === 'restart')
      return Response.json({ result: { restarted: true, mode: 'core', name: 'my-app' } })
    return Response.json({ result: harness.launched })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    eventSource: (url) => {
      const source = new FakeSource(url)
      harness.sources.push(source)
      return source
    },
    fetch: pageFetch,
  })
  const api = createApi(store, { fetch: pageFetch })
  return {
    store,
    api,
    reads: createReads(api, store),
    uiState: createUiState(undefined),
    registry: createRegistry(),
  }
})
vi.stubGlobal(
  'matchMedia',
  (query: string) =>
    ({
      matches: query.includes('min-width'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList,
)

import { registry, store } from '../../../../web/src/sdk/client.ts'
import { Rail } from '../../../projects/rail.solid.tsx'
import { Picker, pickerDialog } from '../../../projects/picker.solid.tsx'
import { useDialog } from '../../../../web/src/sdk/hooks.ts'
import launcherWeb from '../../web.solid.tsx'
import { LaunchDialog } from '../../modal.solid.tsx'

let approved = false
const agent = createAgent({ allow: (step) => !step.confirm || approved })
beforeAll(() => vi.useFakeTimers())
afterAll(() => vi.useRealTimers())
beforeEach(async () => {
  harness.sources.length = 0
  harness.actions.length = 0
  harness.fail.clear()
  harness.launched = undefined
  harness.stopped = []
  harness.projects = [{ name: 'ultimate', url: 'http://127.0.0.1:4747', current: true }]
  approved = false
  store.start()
  harness.sources[0].open()
  await registry.setLoaders({
    '/extensions/projects/web.solid.tsx': async () => ({ default: {} }),
    '/extensions/launcher/web.solid.tsx': async () => ({ default: launcherWeb }),
  })
  await advance(10)
})
afterEach(async () => {
  store.stop()
  await registry.setLoaders({})
})

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

const live = (label: string) =>
  agent.snapshot().find((entry) => !entry.offPage && entry.label === label)?.ref ?? label

async function act(label: string, action: string, args?: unknown[]) {
  const result = agent.act({ steps: [{ ref: live(label), action, args }] })
  await advance(100)
  return result
}

async function mountRail() {
  const container = renderSolid(() => (
    <>
      <Rail />
      <LaunchDialog />
    </>
  ))
  await advance(100)
  container
    .querySelector('nav')!
    .parentElement!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  await advance(10)
  return container
}

const launches = () => harness.actions.filter((call) => call.name === 'start')

it('keeps the rail with one running project while launcher is on, and drops it when launcher is off', async () => {
  const container = await mountRail()
  expect(container.querySelector('nav')).not.toBeNull()
  expect(container.querySelector('[data-launcher-new]')).not.toBeNull()
  await registry.setLoaders({
    '/extensions/projects/web.solid.tsx': async () => ({ default: {} }),
  })
  await advance(10)
  expect(container.querySelector('nav')).toBeNull()
})

it('starts a project from the dialog with the mode’s trust default, after a person approves an agent, and retries after a failure', async () => {
  await mountRail()
  expect(await act('New project', 'press')).toMatchObject({ ok: true })
  expect(await act('What to start', 'setValue', ['clone'])).toMatchObject({ ok: true })
  expect(
    document
      .querySelector<HTMLButtonElement>('[aria-label="Trust .ultimate/ in this folder"]')!
      .getAttribute('aria-checked'),
  ).toBe('false')
  expect(await act('What to start', 'setValue', ['new'])).toMatchObject({ ok: true })
  const trust = () =>
    document
      .querySelector('[aria-label="Trust .ultimate/ in this folder"]')!
      .getAttribute('aria-checked')
  expect(trust()).toBe('true')
  expect(document.body.textContent).toContain('Creates ~/Projects/<name> and runs git init.')
  expect(await act('Folder name', 'setValue', ['my-app'])).toMatchObject({ ok: true })
  expect(document.body.textContent).toContain('Creates ~/Projects/my-app and runs git init.')

  expect(await act('Start', 'press')).toMatchObject({ ok: false })
  expect(launches()).toEqual([])

  harness.fail.set('start', '/home/user/Projects/my-app already exists')
  const start = () => document.querySelector<HTMLButtonElement>('[data-launcher-start]')!
  start().click()
  await advance(50)
  expect(launches()).toEqual([
    { name: 'start', args: { mode: 'new', name: 'my-app', preTrust: true }, source: 'person' },
  ])
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('already exists')
  expect(start().disabled).toBe(false)
  expect(start().textContent).toBe('Start')

  harness.fail.clear()
  harness.launched = {
    name: 'my-app',
    root: '/home/user/Projects/my-app',
    url: 'http://127.0.0.1:4750',
    promptSent: false,
    promptError: 'the instance refused the prompt',
  }
  approved = true
  expect(await act('Initial prompt for @ultimate (optional)', 'setOpen', [true])).toMatchObject({
    ok: true,
  })
  expect(
    await act('Initial prompt for @ultimate', 'setValue', ['Set up the dev server']),
  ).toMatchObject({ ok: true })
  expect(await act('Start', 'press')).toMatchObject({ ok: true })
  await advance(50)
  expect(launches().at(-1)).toEqual({
    name: 'start',
    args: { mode: 'new', name: 'my-app', preTrust: true, prompt: 'Set up the dev server' },
    source: 'agent',
  })
  expect(document.querySelector('[data-launcher-started]')?.textContent).toContain(
    'the instance refused the prompt',
  )
  expect(document.body.textContent).toContain('Open My App →')
})

it('lists stopped projects in a closed drawer and wakes one, showing a failure on its row only', async () => {
  harness.stopped = [
    { name: 'my-app', root: '/home/user/Projects/my-app', home: '/home/user/.ultimate/my-app' },
    { name: 'game', root: '/home/user/Projects/game', home: '/home/user/.ultimate/game' },
  ]
  const container = await mountRail()
  expect(container.querySelector('[data-launcher-stopped]')?.textContent).toBe('Stopped (2)')
  expect(container.querySelector('[data-launcher-wake]')).toBeNull()
  expect(await act('Stopped (2)', 'setOpen', [true])).toMatchObject({ ok: true })

  expect(await act('Start My App', 'press')).toMatchObject({ ok: false })
  expect(harness.actions).toEqual([])

  harness.fail.set('wake', 'supervisor did not start')
  container.querySelector<HTMLButtonElement>('[data-launcher-wake="my-app"]')!.click()
  await advance(50)
  expect(harness.actions).toEqual([
    { name: 'wake', args: { root: '/home/user/Projects/my-app' }, source: 'person' },
  ])
  const row = (name: string) =>
    container.querySelector(`[data-launcher-wake="${name}"]`)!.parentElement!
  expect(row('my-app').textContent).toContain('supervisor did not start')
  expect(row('game').textContent).not.toContain('supervisor did not start')
  expect(
    container.querySelector<HTMLButtonElement>('[data-launcher-wake="my-app"]')!.disabled,
  ).toBe(false)
  expect(container.querySelector<HTMLButtonElement>('[data-launcher-wake="game"]')!.disabled).toBe(
    false,
  )
})

it('restarts and stops a local project from its row menu, a person approving an agent, and recovers from a failed stop', async () => {
  harness.projects = [
    ...harness.projects,
    { name: 'my-app', url: 'http://127.0.0.1:4750', current: false },
    { name: 'game', url: 'https://tower.example.ts.net:4748', current: false, machine: 'tower' },
  ]
  const container = await mountRail()
  expect(container.querySelector('[data-launcher-row-menu="game"]')).toBeNull()
  container.querySelector<HTMLElement>('a[data-project="my-app"]')!.focus()
  await advance(10)
  expect(await act('Actions for My App', 'press', ['Restart'])).toMatchObject({ ok: true })
  await advance(50)
  expect(harness.actions).toEqual([
    { name: 'restart', args: { url: 'http://127.0.0.1:4750' }, source: 'agent' },
  ])

  expect(await act('Actions for My App', 'press', ['Stop'])).toMatchObject({ ok: false })
  expect(harness.actions.filter((call) => call.name === 'stop')).toEqual([])

  harness.fail.set('stop', 'driver refused to stop')
  approved = true
  expect(await act('Actions for My App', 'press', ['Stop'])).toMatchObject({ ok: true })
  await advance(50)
  expect(harness.actions.at(-1)).toEqual({
    name: 'stop',
    args: { url: 'http://127.0.0.1:4750' },
    source: 'agent',
  })
  const menu = container.querySelector<HTMLButtonElement>('[data-launcher-row-menu="my-app"]')!
  expect(menu.parentElement!.textContent).toContain('driver refused to stop')
  expect(menu.disabled).toBe(false)
})

it('asks before stopping this instance and passes self only once confirmed', async () => {
  const container = await mountRail()
  container.querySelector<HTMLButtonElement>('[data-launcher-row-menu="ultimate"]')!.click()
  await advance(50)
  const stop = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
    item.textContent?.includes('Stop this Ultimate'),
  )!
  stop.click()
  await advance(50)
  expect(harness.actions).toEqual([])
  const confirm = container.querySelector('[data-launcher-confirm-stop]')!
  expect(confirm.textContent).toContain('Stop Ultimate?')
  confirm.querySelectorAll<HTMLButtonElement>('button')[1].click()
  await advance(50)
  expect(harness.actions).toEqual([
    { name: 'stop', args: { url: 'http://127.0.0.1:4747', self: true }, source: 'person' },
  ])
})

it('lists stopped projects and New project in the picker, and keeps a failed wake inline', async () => {
  harness.stopped = [
    { name: 'my-app', root: '/home/user/Projects/my-app', home: '/home/user/.ultimate/my-app' },
  ]
  harness.fail.set('wake', 'supervisor did not start')
  renderSolid(() => {
    const [, show] = useDialog(pickerDialog)
    return (
      <>
        <button onClick={() => show(true)} type="button">
          open picker
        </button>
        <Picker />
      </>
    )
  })
  document.querySelector<HTMLButtonElement>('button')!.click()
  await advance(100)
  const items = () =>
    [...document.querySelectorAll('[data-slot="command-item"]')].map((item) => item.textContent)
  expect(items()).toEqual([
    expect.stringContaining('Ultimate'),
    'My App~/Projects/my-app',
    'New project…',
  ])
  expect(await act('Search projects', 'setQuery', ['zzz'])).toMatchObject({ ok: true })
  expect(items()).toEqual(['New project…'])
  expect(await act('Search projects', 'setQuery', ['my'])).toMatchObject({ ok: true })
  expect(
    await act('Search projects', 'run', ['launcher:wake:/home/user/Projects/my-app']),
  ).toMatchObject({ ok: true })
  await advance(50)
  expect(harness.actions).toEqual([
    { name: 'wake', args: { root: '/home/user/Projects/my-app' }, source: 'agent' },
  ])
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    'supervisor did not start',
  )
})
