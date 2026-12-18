import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { expectDistinctAgentNames } from '../../../../test/web/agent-names.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { RunningProject } from '../../refs.ts'
import { parseConversationId } from '../../../../lib/ids.shared.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  pinned: false,
  pins: [] as { pinned: boolean; source: string | null }[],
  calls: [] as string[],
  projects: [] as RunningProject[],
  slowPinReads: false,
  failPinWrites: false,
  failUnpins: false,
  rejected: [] as boolean[],
  slowWrites: [] as (() => void)[],
  holdWrites: false,
  failPinReads: false,
  release: [] as (() => void)[],
  wide: true,
  coarse: false,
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
    const action = /^\/api\/extensions\/projects\/actions\/(\w+)$/.exec(path)?.[1]
    if (!action) return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    harness.calls.push(action)
    if (action === 'list') return Response.json({ result: harness.projects })
    const { args } = JSON.parse(init!.body as string) as { args: { pinned?: boolean } }
    if (
      args.pinned !== undefined &&
      (harness.failPinWrites || (harness.failUnpins && !args.pinned))
    ) {
      harness.rejected.push(args.pinned)
      return Response.json({ error: 'pin file is read-only' }, { status: 500 })
    }
    if (args.pinned === undefined && harness.failPinReads)
      return Response.json({ error: 'pin file is unreadable' }, { status: 500 })
    if (args.pinned !== undefined && harness.holdWrites)
      await new Promise<void>((resolve) => harness.slowWrites.push(resolve))
    if (args.pinned !== undefined) {
      harness.pins.push({
        pinned: args.pinned,
        source: new Headers(init?.headers).get('x-ultimate-source'),
      })
      harness.pinned = args.pinned
    } else if (harness.slowPinReads) {
      const answer = { pinned: harness.pinned }
      await new Promise<void>((resolve) => harness.release.push(resolve))
      return Response.json({ result: answer })
    }
    return Response.json({ result: { pinned: harness.pinned } })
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
  const registry = createRegistry()
  return {
    store,
    api,
    reads: createReads(api, store),
    uiState: createUiState(undefined),
    registry,
  }
})
const viewportChanges = new Set<() => void>()
vi.stubGlobal(
  'matchMedia',
  (query: string) =>
    ({
      get matches() {
        return query === '(pointer: coarse)'
          ? harness.coarse
          : harness.wide && query.includes('min-width')
      },
      addEventListener: (_: string, listener: () => void) => viewportChanges.add(listener),
      removeEventListener: (_: string, listener: () => void) => viewportChanges.delete(listener),
    }) as unknown as MediaQueryList,
)
const resize = (wide: boolean) => {
  harness.wide = wide
  for (const listener of viewportChanges) listener()
}

let visibility: DocumentVisibilityState = 'visible'
Object.defineProperty(document, 'visibilityState', { get: () => visibility })
function setVisibility(state: DocumentVisibilityState) {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
  flush()
}

import { registry, store } from '../../../../web/src/sdk/client.ts'
import { OpeningBar, Rail } from '../../rail.solid.tsx'
import { PhoneButton, Picker } from '../../picker.solid.tsx'

const agent = createAgent()
beforeAll(() => vi.useFakeTimers())
afterAll(() => vi.useRealTimers())
beforeEach(async () => {
  setVisibility('visible')
  harness.sources.length = 0
  harness.pins.length = 0
  harness.calls.length = 0
  harness.pinned = false
  harness.slowPinReads = false
  harness.failPinWrites = false
  harness.failUnpins = false
  harness.rejected.length = 0
  harness.holdWrites = false
  harness.slowWrites.length = 0
  harness.failPinReads = false
  resize(true)
  harness.coarse = false
  store.setUi({ dialogs: {} })
  harness.projects = [
    { name: 'ultimate', url: 'http://127.0.0.1:4747', current: true, busy: 1, waiting: 0 },
    {
      name: 'ultimate-eval',
      url: 'http://127.0.0.1:4748',
      current: false,
      busy: 0,
      idle: 3,
      waiting: 2,
      failed: 1,
      behind: 4,
    },
    {
      name: 'my-app',
      url: 'http://127.0.0.1:4750',
      current: false,
      repo: { name: 'owner/my-app', url: 'https://github.com/owner/my-app', visibility: 'private' },
    },
  ]
  store.start()
  harness.sources[0].open()
  await vi.advanceTimersByTimeAsync(5_000)
})
afterEach(() => store.stop())

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

async function mount() {
  const container = renderSolid(() => (
    <>
      <Rail />
      <OpeningBar />
    </>
  ))
  await advance(100)
  return container
}

const rail = (container: HTMLElement) => container.querySelector('nav')?.parentElement
const calls = (name: string) => harness.calls.filter((call) => call === name).length

it('lists projects by name, leaves the current project unfocusable, and an agent pins the rail', async () => {
  const container = await mount()
  const rows = [...container.querySelectorAll<HTMLElement>('[data-project]')]
  expect(rows.map((row) => [row.dataset.project, row.getAttribute('href'), row.ariaLabel])).toEqual(
    [
      ['ultimate', null, 'Ultimate · :4747 · working · this tab'],
      [
        'ultimate-eval',
        'http://127.0.0.1:4748/?conversation=',
        'Ultimate Eval · :4748 · 2 for you',
      ],
      ['my-app', 'http://127.0.0.1:4750/?conversation=', 'My App · owner/my-app · :4750'],
    ],
  )
  const currentRow = container.querySelector<HTMLButtonElement>('button[aria-current="page"]')!
  expect(currentRow.dataset.project).toBe('ultimate')
  expect(currentRow.disabled).toBe(true)
  rows[1].focus()
  currentRow.focus()
  expect(document.activeElement).toBe(rows[1])
  rows[1].blur()
  flush()

  rail(container)!.dispatchEvent(new MouseEvent('mouseenter'))
  await advance(149)
  expect(container.textContent).not.toContain('working')
  await advance(1)
  expect(container.textContent).toContain('2 for you · 1 working')
  await expectDistinctAgentNames(agent)

  const current = agent
    .snapshot()
    .find((entry) => !entry.offPage && entry.label === currentRow.ariaLabel)
  expect(current).toMatchObject({ disabled: true })
  expect(await agent.query({ text: 'Ultimate' })).toEqual(
    expect.arrayContaining([expect.objectContaining({ ref: current!.ref })]),
  )
  const blocked = agent.act({ steps: [{ ref: current!.ref, action: 'press' }] })
  await advance(100)
  expect((await blocked).ok).toBe(false)
  expect(await agent.query({ text: 'My App' })).toEqual(
    expect.arrayContaining([expect.objectContaining({ label: rows[2].ariaLabel })]),
  )
  const pin = agent.snapshot().find((entry) => entry.label === 'Pin the projects rail open')
  expect(pin?.pressed).toBe(false)
  const pressed = agent.act({ steps: [{ ref: pin!.ref, action: 'setPressed', args: [true] }] })
  await advance(100)
  expect(await pressed).toMatchObject({ ok: true })
  expect(harness.pins).toEqual([{ pinned: true, source: 'agent' }])
  rail(container)!.dispatchEvent(new MouseEvent('mouseleave'))
  await advance(10)
  expect(
    container.querySelector('[aria-label="Unpin the projects rail"]')?.getAttribute('aria-pressed'),
  ).toBe('true')
  container.querySelector<HTMLButtonElement>('[aria-label="Unpin the projects rail"]')!.click()
  await advance(10)
  expect(harness.pins.at(-1)).toEqual({ pinned: false, source: 'person' })
})

const pinButton = (container: HTMLElement, label: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!
const pinnedOpen = (container: HTMLElement) => rail(container)!.className.includes('w-68')

async function openRail(container: HTMLElement) {
  rail(container)!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  await advance(10)
}
async function closeRail(container: HTMLElement) {
  rail(container)!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  await advance(10)
}

it('keeps a pin over a shared-pin read that was still answering when it was pressed', async () => {
  harness.slowPinReads = true
  const container = renderSolid(() => <Rail />)
  await advance(100)
  expect(harness.release).toHaveLength(1)
  harness.slowPinReads = false
  await openRail(container)
  pinButton(container, 'Pin the projects rail open').click()
  await advance(10)
  await closeRail(container)
  expect(pinnedOpen(container)).toBe(true)

  for (const release of harness.release.splice(0)) release()
  await advance(10)
  expect(harness.pins).toEqual([{ pinned: true, source: 'person' }])
  expect(pinnedOpen(container)).toBe(true)
})

it('falls back to the stored pin when writing it fails', async () => {
  const container = await mount()
  harness.failPinWrites = true
  await openRail(container)
  pinButton(container, 'Pin the projects rail open').click()
  await advance(10)
  await closeRail(container)
  expect(harness.pins).toEqual([])
  expect(pinnedOpen(container)).toBe(false)

  harness.failPinWrites = false
  harness.pinned = true
  await advance(30_000)
  expect(pinnedOpen(container)).toBe(true)
})

it('keeps a saved pin when the read after it fails, and when the unpin after it fails', async () => {
  const container = await mount()
  await advance(30_000)
  harness.failPinReads = true
  await openRail(container)
  pinButton(container, 'Pin the projects rail open').click()
  await advance(10)
  await closeRail(container)
  expect(harness.pins).toEqual([{ pinned: true, source: 'person' }])
  expect(pinnedOpen(container)).toBe(true)
  await openRail(container)
  harness.failUnpins = true
  pinButton(container, 'Unpin the projects rail').click()
  await advance(10)
  await closeRail(container)
  expect(harness.rejected).toEqual([false])
  expect(harness.pins).toEqual([{ pinned: true, source: 'person' }])
  expect(pinnedOpen(container)).toBe(true)
})

it('holds a pressed control until its write settles, also on a reopened rail', async () => {
  const container = await mount()
  await openRail(container)
  const button = pinButton(container, 'Pin the projects rail open')
  button.click()
  button.click()
  await advance(10)
  expect(harness.pins).toEqual([{ pinned: true, source: 'person' }])
  harness.holdWrites = true
  pinButton(container, 'Unpin the projects rail').click()
  await advance(10)
  await closeRail(container)
  await openRail(container)
  pinButton(container, 'Pin the projects rail open').click()
  await advance(10)
  expect(harness.slowWrites).toHaveLength(1)
  for (const release of harness.slowWrites.splice(0)) release()
  await advance(10)
  await closeRail(container)
  expect(harness.pins).toEqual([
    { pinned: true, source: 'person' },
    { pinned: false, source: 'person' },
  ])
  expect(pinnedOpen(container)).toBe(false)
})

it('reads the machine-wide pin once, whichever conversation is shown', async () => {
  const container = await mount()
  harness.failPinReads = true
  await openRail(container)
  pinButton(container, 'Pin the projects rail open').click()
  await advance(10)
  await closeRail(container)
  const reads = calls('pin')
  store.show(parseConversationId(42))
  await advance(100)
  expect(calls('pin')).toBe(reads)
  expect(pinnedOpen(container)).toBe(true)
})

it('polls the list every 4 s and the shared pin every 30 s, only while the tab is shown', async () => {
  setVisibility('hidden')
  harness.projects = harness.projects.slice(0, 1)
  const container = await mount()
  expect(container.querySelector('nav')).toBeNull()
  const hidden = [calls('list'), calls('pin')]
  await advance(60_000)
  expect([calls('list'), calls('pin')]).toEqual(hidden)

  harness.projects = [
    ...harness.projects,
    { name: 'my-app', url: 'http://127.0.0.1:4750', current: false },
  ]
  setVisibility('visible')
  await advance(10)
  expect(container.querySelectorAll('[data-project]')).toHaveLength(2)
  expect([calls('list'), calls('pin')]).toEqual([hidden[0] + 1, hidden[1] + 1])
  await advance(3_989)
  expect(calls('list')).toBe(hidden[0] + 1)
  await advance(1)
  expect(calls('list')).toBe(hidden[0] + 2)
  await advance(4_000)
  expect(calls('list')).toBe(hidden[0] + 3)
  await advance(21_999)
  expect(calls('pin')).toBe(hidden[1] + 1)
  await advance(1)
  expect(calls('pin')).toBe(hidden[1] + 2)

  setVisibility('hidden')
  const stopped = [calls('list'), calls('pin')]
  await advance(60_000)
  expect([calls('list'), calls('pin')]).toEqual(stopped)
})

it('gives way to another extension’s rail and to a phone', async () => {
  const container = await mount()
  expect(container.querySelector('nav')).not.toBeNull()
  resize(false)
  flush()
  expect(container.querySelector('nav')).toBeNull()
  const suppressed = calls('list') + calls('pin')
  await advance(60_000)
  expect(calls('list') + calls('pin')).toBe(suppressed)
  resize(true)
  flush()
  expect(container.querySelector('nav')).not.toBeNull()

  await registry.setLoaders({
    '/extensions/projects/web.solid.tsx': async () => ({ default: {} }),
    '/extensions/fleet/web.solid.tsx': async () => ({
      default: { slots: { 'shell.rail': () => null } },
    }),
  })
  flush()
  expect(container.querySelector('nav')).toBeNull()
  const beside = calls('list') + calls('pin')
  await advance(60_000)
  expect(calls('list') + calls('pin')).toBe(beside)
  await registry.setLoaders({})
})

it('groups other machines under their label, links them to their tailnet address, and dims an offline one', async () => {
  harness.projects = [
    ...harness.projects,
    {
      name: 'my-app',
      url: 'https://laptop.tail1234.ts.net:4747',
      current: false,
      machine: 'laptop',
      busy: 1,
    },
    {
      name: 'game',
      url: 'https://tower.tail1234.ts.net:4748',
      current: false,
      machine: 'tower',
      offline: true,
    },
  ]
  const container = await mount()
  await openRail(container)
  const rows = [...container.querySelectorAll<HTMLElement>('[data-project]')]
  expect(rows.map((row) => [row.getAttribute('href'), row.ariaLabel])).toEqual([
    [null, 'Ultimate · :4747 · working · this tab'],
    ['http://127.0.0.1:4748/?conversation=', 'Ultimate Eval · :4748 · 2 for you'],
    ['http://127.0.0.1:4750/?conversation=', 'My App · owner/my-app · :4750'],
    ['https://laptop.tail1234.ts.net:4747/?conversation=', 'My App · laptop · :4747 · working'],
    ['https://tower.tail1234.ts.net:4748/?conversation=', 'Game · :4748 · offline'],
  ])
  expect(container.querySelector('[title="tower · offline"]')?.textContent).toContain('offline')
  expect(container.querySelector('[title="laptop"]')).not.toBeNull()
})

it('opens the picker from the phone button with the rail’s projects grouped by machine, the current one not offered', async () => {
  resize(false)
  harness.projects = [
    ...harness.projects,
    {
      name: 'game',
      url: 'https://tower.tail1234.ts.net:4748',
      current: false,
      machine: 'tower',
      offline: true,
    },
  ]
  const container = renderSolid(() => (
    <>
      <PhoneButton />
      <Picker />
    </>
  ))
  await advance(100)
  container.querySelector<HTMLButtonElement>('[aria-label="Open project picker"]')!.click()
  await advance(100)
  const dialog = document.querySelector('[role="dialog"]')!
  expect(
    [...dialog.querySelectorAll('[data-slot="command-group"]')].map((group) =>
      [...group.querySelectorAll('[data-slot="command-item"]')].map((item) => [
        item.textContent,
        item.getAttribute('aria-disabled') === 'true',
      ]),
    ),
  ).toEqual([
    [
      ['Ultimate1 running · 0 waitingthis tab', true],
      ['Ultimate Eval0 running · 3 idle · 2 waiting1 failed · 4 behind2 for you:4748', false],
      ['My App:4750', false],
    ],
    [['Game:4748', false]],
  ])
  expect(dialog.textContent).toContain('This machine')
  expect(dialog.textContent).toContain('toweroffline')
})

it.each([true, false])(
  'opens the picker with touch keyboard = %s without changing tap-to-search',
  async (coarse) => {
    resize(false)
    harness.coarse = coarse
    const container = renderSolid(() => (
      <>
        <PhoneButton />
        <Picker />
      </>
    ))
    await advance(100)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    container.querySelector<HTMLButtonElement>('[aria-label="Open project picker"]')!.click()
    await advance(100)
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!
    const input = dialog.querySelector<HTMLInputElement>('[aria-label="Search projects"]')!
    expect(document.activeElement).toBe(coarse ? dialog : input)

    input.focus()
    expect(document.activeElement).toBe(input)
    input.setRangeText('my-app')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await advance(100)
    expect(dialog.textContent).toContain('My App')
    expect(dialog.textContent).not.toContain('Ultimate Eval')
  },
)

it('unfolds a row’s stats only after resting 400 ms on its swatch, swaps them at once to the next swatch, and folds them on leaving', async () => {
  harness.pinned = true
  const container = await mount()
  await advance(100)
  const rows = [...container.querySelectorAll<HTMLElement>('[data-project]')]
  const swatchOf = (row: HTMLElement) => row.querySelector('[data-project-swatch]')!.parentElement!
  const unfolded = () =>
    [...container.querySelectorAll('[data-stats]')].map((stats) => stats.textContent)
  swatchOf(rows[1]).dispatchEvent(new PointerEvent('pointerenter'))
  await advance(200)
  swatchOf(rows[1]).dispatchEvent(new PointerEvent('pointerleave'))
  await advance(400)
  expect(unfolded()).toEqual([])
  swatchOf(rows[1]).dispatchEvent(new PointerEvent('pointerenter'))
  await advance(399)
  expect(unfolded()).toEqual([])
  await advance(1)
  expect(unfolded()).toEqual(['0 running · 3 idle · 2 waiting1 failed · 4 behind'])
  swatchOf(rows[1]).dispatchEvent(new PointerEvent('pointerleave'))
  rows[1].parentElement!.dispatchEvent(new PointerEvent('pointerleave'))
  flush()
  swatchOf(rows[0]).dispatchEvent(new PointerEvent('pointerenter'))
  flush()
  expect(unfolded()).toEqual(['1 running · 0 waiting'])
  rows[0].parentElement!.dispatchEvent(new PointerEvent('pointerleave'))
  flush()
  expect(unfolded()).toEqual([])
  expect(rows[1].parentElement!.title).toBe(
    'Ultimate Eval · :4748 · 2 for you\n0 running · 3 idle · 2 waiting\n1 failed · 4 behind',
  )
})

it('rings a tile amber while a question waits, even while it works, and glows once only work is left', async () => {
  harness.projects = [
    harness.projects[0],
    { name: 'my-app', url: 'http://127.0.0.1:4750', current: false, busy: 2, waiting: 1 },
  ]
  const container = await mount()
  await advance(4_000)
  const swatch = () => container.querySelector<HTMLElement>('[data-project-swatch="my-app"]')!
  expect(swatch().className).toContain('var(--color-warning)')
  expect(swatch().className).not.toContain('animate-glow')
  harness.projects = [harness.projects[0], { ...harness.projects[1], waiting: 0 }]
  await advance(4_000)
  expect(swatch().className).toContain('animate-glow')
  expect(swatch().className).not.toContain('var(--color-warning)')
  harness.projects = [harness.projects[0], { ...harness.projects[1], busy: 0 }]
  await advance(4_000)
  expect(swatch().className).not.toContain('animate-glow')
})
