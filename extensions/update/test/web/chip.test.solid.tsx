import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { Channel, RemoteMachineUpdate, UpdateResult, UpdateState } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  actions: [] as { name: string; args: unknown; source: string | null }[],
  requests: [] as { path: string; source: string | null }[],
  failAction: undefined as { name: string; error: string } | undefined,
  remotes: [] as RemoteMachineUpdate[],
  remoteResult: { ok: true } as Partial<UpdateResult>,
  state: {
    root: '/home/user/ultimate',
    branch: 'main',
    version: '2026.12.0',
    channel: 'nightly' as Channel,
    behind: 1,
    commits: [{ sha: 'b2', subject: 'Reload the web' }],
    layers: { live: true, core: false, lockfile: false, bin: false },
    install: false,
    restart: false,
    autoRestartWhenIdle: false,
  } as UpdateState,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const server = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    const source = new Headers(init?.headers).get('x-ultimate-source')
    if (init?.method === 'POST' && !path.startsWith('/api/events/')) {
      harness.requests.push({ path, source })
    }
    if (path === '/api/restart') return Response.json({ generation: 2 })
    const action = /^\/api\/extensions\/update\/actions\/([\w-]+)$/.exec(path)
    if (!action) return server.handle(path, init) ?? Response.json({ ok: true })
    const { args } = JSON.parse(init!.body as string) as { args: unknown }
    harness.actions.push({ name: action[1], args, source })
    if (harness.failAction?.name === action[1]) {
      return Response.json({ error: harness.failAction.error }, { status: 500 })
    }
    if (action[1] === 'remotes') return Response.json({ result: harness.remotes })
    if (action[1] === 'update-remote') return Response.json({ result: harness.remoteResult })
    if (action[1] === 'set-auto-restart') {
      const enabled = (args as { enabled: boolean }).enabled
      harness.state = { ...harness.state, autoRestartWhenIdle: enabled }
      return Response.json({ result: harness.state })
    }
    if (action[1] === 'merge' || action[1] === 'upgrade')
      return Response.json({ result: { id: 9 } })
    if (action[1] === 'set-channel') {
      const channel = (args as { channel: Channel }).channel
      harness.state = { ...harness.state, channel }
      return Response.json({ result: harness.state })
    }
    if (action[1] === 'update' && !harness.state.install) {
      const updated = {
        ok: true,
        from: 'a1',
        to: 'b2',
        commits: 1,
        layers: harness.state.layers!,
        install: 'skipped',
      } as const
      harness.state = { ...harness.state, behind: 0, commits: [], updated }
      return Response.json({ result: updated })
    }
    return Response.json({ result: harness.state })
  }
  const { answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const pageFetch = answerReadsWith(fetch)
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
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
    uiState: createUiState(undefined),
  }
})

import { ROOT } from '../../../../web/src/sdk/api.ts'
import { reads, store } from '../../../../web/src/sdk/client.ts'
import { Chip, UpdateSection, UpdateSummary } from '../../chip.solid.tsx'
import { StateAction } from '../../refs.ts'

const base = harness.state
let approved = false
const agent = createAgent({ allow: (step) => !step.confirm || approved })
beforeEach(() => {
  vi.useFakeTimers()
  harness.requests.length = 0
  harness.actions.length = 0
  harness.sources.length = 0
  harness.failAction = undefined
  harness.remotes = []
  harness.remoteResult = { ok: true }
  approved = false
  store.start()
  harness.sources[0].open()
})
afterEach(() => {
  store.stop()
  vi.useRealTimers()
})

async function act(step: Parameters<typeof agent.act>[0]['steps'][number]) {
  const result = agent.act({ steps: [step] })
  await vi.advanceTimersByTimeAsync(100)
  flush()
  return result
}

async function seed(state: Partial<UpdateState> = {}) {
  harness.state = { ...base, ...state }
  await reads.get(StateAction.extension, StateAction.name, null, ROOT).refetch()
}

async function mountChip(state: Partial<UpdateState> = {}) {
  await seed(state)
  const container = renderSolid(() => <Chip />)
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(
    await act({ ref: 'Updates to the Ultimate clone', action: 'setOpen', args: [true] }),
  ).toMatchObject({ ok: true })
  await expectDistinctAgentNames(agent)
  return container
}

async function expectApproval(button: string, path: string) {
  const requests = () => harness.requests.filter((call) => call.path === path)
  const press = () => act({ ref: button, action: 'press' })
  expect(await press()).toMatchObject({ ok: false })
  expect(requests()).toEqual([])
  approved = true
  expect(await press()).toMatchObject({ ok: true })
  return requests()
}

it('lets an agent open the update popover and update the clone once a person approves', async () => {
  const container = await mountChip()
  expect(container.querySelector('[data-update]')?.textContent).toBe('1 new · update')
  expect(container.querySelector('[data-update-now]')).not.toBeNull()
  const path = '/api/extensions/update/actions/update'
  expect(await expectApproval('Update now', path)).toEqual([{ path, source: 'agent' }])
  expect(harness.actions).toContainEqual({ name: 'update', args: null, source: 'agent' })
  expect(container.textContent).toContain('Updated a1..b2 · 1 commit')
})

it('retries pnpm install for an agent only once a person approves', async () => {
  await mountChip({ behind: 0, commits: [], install: true })
  const path = '/api/extensions/update/actions/update'
  expect(await expectApproval('Retry pnpm install', path)).toEqual([{ path, source: 'agent' }])
})

it('explains an unrelated origin/main behind a quiet chip and offers no way to take it', async () => {
  const refused = 'origin/main shares no commit with this checkout. To follow the app, run: git …'
  const container = await mountChip({ behind: 0, commits: [], refused, unrelated: true })
  expect(container.querySelector('[data-update]')?.className).not.toContain('text-warning')
  expect(container.querySelector('[data-update-unrelated]')?.textContent).toBe(refused)
  expect(container.textContent.split(refused)).toHaveLength(2)
  expect(container.textContent).not.toContain('up to date')
  for (const offer of ['now', 'merge', 'upgrade'])
    expect(container.querySelector(`[data-update-${offer}]`)).toBeNull()
})

it('asks @ultimate to merge for an agent only once a person approves', async () => {
  await mountChip({ refused: 'diverged', merge: true, ahead: 1, devCheckout: true })
  const path = '/api/extensions/update/actions/merge'
  expect(await expectApproval('Update with @ultimate', path)).toEqual([{ path, source: 'agent' }])
})

it('restarts for an agent only once a person approves', async () => {
  await mountChip({ behind: 0, commits: [], restart: true })
  const path = '/api/restart'
  expect(await expectApproval('Restart now', path)).toEqual([{ path, source: 'agent' }])
})

it('shows only Upgrade with @ultimate when a migration is pending and gates it on person approval', async () => {
  const container = await mountChip({
    channel: 'stable',
    targetTag: 'v2026.12.1',
    targetVersion: '2026.12.1',
    migrations: ['migrations/2026.12.1-change.md'],
  })
  expect(container.querySelector('[data-update]')?.textContent).toBe('v2026.12.1 · upgrade')
  expect(document.body.querySelector('[data-update-now]')).toBeNull()
  expect(document.body.querySelector('[data-update-upgrade]')).not.toBeNull()
  expect(document.body.textContent).toContain('migrations/2026.12.1-change.md')
  const path = '/api/extensions/update/actions/upgrade'
  expect(await expectApproval('Upgrade with @ultimate', path)).toEqual([{ path, source: 'agent' }])
})

it('records writer attribution for channel switches and keeps the UI accurate on rejected or failed writes', async () => {
  await mountChip({ channel: 'stable', behind: 0, commits: [], noReleases: true })
  expect(document.body.querySelector('[data-update-no-releases]')).not.toBeNull()

  const path = '/api/extensions/update/actions/set-channel'
  const refused = await act({ ref: 'Update channel', action: 'setValue', args: ['nightly'] })
  expect(refused).toMatchObject({ ok: false })
  expect(harness.requests.filter((call) => call.path === path)).toEqual([])
  expect(document.body.querySelector('[data-update-channel] [data-checked]')?.textContent).toBe(
    'Stable',
  )

  harness.failAction = { name: 'set-channel', error: 'settings.json is read-only' }
  const nightlyButton = [...document.body.querySelectorAll('[data-update-channel] button')].find(
    (button) => button.textContent?.trim() === 'Nightly',
  ) as HTMLButtonElement
  nightlyButton.click()
  await vi.advanceTimersByTimeAsync(50)
  flush()
  expect(harness.actions).toContainEqual({
    name: 'set-channel',
    args: { channel: 'nightly' },
    source: 'person',
  })
  expect(document.body.textContent).toContain('settings.json is read-only')
  expect(document.body.querySelector('[data-update-channel] [data-checked]')?.textContent).toBe(
    'Stable',
  )

  harness.failAction = undefined
  approved = true
  expect(await act({ ref: 'Update channel', action: 'setValue', args: ['nightly'] })).toMatchObject(
    { ok: true },
  )
  expect(harness.actions).toContainEqual({
    name: 'set-channel',
    args: { channel: 'nightly' },
    source: 'agent',
  })
  expect(document.body.querySelector('[data-update-channel] [data-checked]')?.textContent).toBe(
    'Nightly',
  )
})

it('renders dev checkouts, waiting-for-release status, and the Settings section + summary', async () => {
  await seed({
    channel: 'stable',
    behind: 0,
    commits: [],
    waitingForRelease: true,
    latestTag: 'v2026.12.0',
  })
  const waiting = renderSolid(() => (
    <>
      <UpdateSummary />
      <UpdateSection />
    </>
  ))
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(waiting.textContent).toContain('v2026.12.0 · nightly → stable')
  expect(waiting.querySelector('[data-update-waiting-release]')?.textContent).toContain(
    'On nightly (ahead of v2026.12.0) · will switch to stable at the next release.',
  )
  expect(waiting.querySelector('[data-update-channel]')).not.toBeNull()

  await seed({ channel: 'stable', behind: 0, commits: [], devCheckout: true })
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(waiting.textContent).toContain('v2026.12.0 · dev')
  expect(waiting.querySelector('[data-update-channel]')).toBeNull()
  expect(waiting.querySelector('[data-update-dev]')?.textContent).toBe('dev')
})

const calls = (name: string) => harness.actions.filter((call) => call.name === name)

async function mountSection(state: Partial<UpdateState> = {}) {
  await seed(state)
  const container = renderSolid(() => <UpdateSection />)
  await vi.advanceTimersByTimeAsync(10)
  flush()
  return container
}

const autoRestart = (container: HTMLElement) =>
  container.querySelector<HTMLButtonElement>('[aria-label="Auto-restart after updates"]')!

it('toggles auto-restart after updates for a person, gates an agent, and keeps the stored value when a write fails', async () => {
  const container = await mountSection({ behind: 0, commits: [], autoRestartWhenIdle: false })
  expect(autoRestart(container).getAttribute('aria-checked')).toBe('false')

  expect(
    await act({ ref: 'Auto-restart after updates', action: 'setChecked', args: [true] }),
  ).toMatchObject({ ok: false })
  expect(calls('set-auto-restart')).toEqual([])

  harness.failAction = { name: 'set-auto-restart', error: 'settings.json is read-only' }
  autoRestart(container).click()
  await vi.advanceTimersByTimeAsync(50)
  flush()
  expect(calls('set-auto-restart')).toEqual([
    { name: 'set-auto-restart', args: { enabled: true }, source: 'person' },
  ])
  expect(container.textContent).toContain('settings.json is read-only')
  expect(autoRestart(container).getAttribute('aria-checked')).toBe('false')
  expect(autoRestart(container).disabled).toBe(false)

  harness.failAction = undefined
  approved = true
  expect(
    await act({ ref: 'Auto-restart after updates', action: 'setChecked', args: [true] }),
  ).toMatchObject({ ok: true })
  await vi.advanceTimersByTimeAsync(50)
  flush()
  expect(calls('set-auto-restart').at(-1)).toEqual({
    name: 'set-auto-restart',
    args: { enabled: true },
    source: 'agent',
  })
  expect(autoRestart(container).getAttribute('aria-checked')).toBe('true')
  expect(container.textContent).not.toContain('settings.json is read-only')
})

it('keeps auto-restart off and disabled in a dev checkout', async () => {
  const container = await mountSection({ behind: 0, commits: [], devCheckout: true })
  expect(autoRestart(container).disabled).toBe(true)
  expect(container.textContent).toContain('Not available in a dev checkout.')
})

it('asks other machines only while the popover is open and shows nothing without remotes', async () => {
  await seed()
  const container = renderSolid(() => <Chip />)
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(calls('remotes')).toEqual([])
  expect(
    await act({ ref: 'Updates to the Ultimate clone', action: 'setOpen', args: [true] }),
  ).toMatchObject({ ok: true })
  expect(calls('remotes')).toHaveLength(1)
  expect(document.body.querySelector('[data-update-remotes]')).toBeNull()
  expect(document.body.textContent).not.toContain('Other machines')
  expect(container.querySelector('[data-update]')).not.toBeNull()
})

it('updates a fast-forwardable machine, links one with migrations, and recovers from refused or failed updates', async () => {
  harness.remotes = [
    {
      machine: 'laptop',
      url: 'https://laptop.example.ts.net:4747',
      version: '2026.12.0',
      behind: 2,
    },
    {
      machine: 'tower',
      url: 'https://tower.example.ts.net:4747',
      behind: 3,
      migrations: ['migrations/2026.12.1-change.md'],
    },
  ]
  await mountChip({ behind: 0, commits: [] })
  const laptop = () => document.body.querySelector('[data-update-remote="laptop"]')!
  const tower = () => document.body.querySelector('[data-update-remote="tower"]')!
  expect(laptop().textContent).toContain('laptop · v2026.12.0 · 2 behind')
  const upgrade = tower().querySelector('a')!
  expect(upgrade.textContent).toBe('Upgrade on tower ↗')
  expect(upgrade.getAttribute('href')).toBe('https://tower.example.ts.net:4747/')
  expect(tower().querySelector('button')).toBeNull()

  const path = '/api/extensions/update/actions/update-remote'
  expect(await expectApproval('Update laptop', path)).toEqual([{ path, source: 'agent' }])
  expect(calls('update-remote')).toEqual([
    { name: 'update-remote', args: { machine: 'laptop' }, source: 'agent' },
  ])

  harness.remoteResult = { ok: false, refused: 'uncommitted changes' }
  laptop().querySelector('button')!.click()
  await vi.advanceTimersByTimeAsync(50)
  flush()
  expect(calls('update-remote').at(-1)?.source).toBe('person')
  expect(laptop().textContent).toContain('uncommitted changes')
  expect(laptop().querySelector('button')!.disabled).toBe(false)

  harness.failAction = { name: 'update-remote', error: 'laptop did not answer' }
  laptop().querySelector('button')!.click()
  await vi.advanceTimersByTimeAsync(50)
  flush()
  expect(laptop().textContent).toContain('laptop did not answer')
  expect(laptop().textContent).not.toContain('uncommitted changes')
  expect(laptop().querySelector('button')!.disabled).toBe(false)
  expect(laptop().querySelector('button')!.textContent).toBe('Update')
})
