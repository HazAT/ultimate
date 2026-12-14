import { settle } from '@ui-sdk/core/testing'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import type { StreamedView, SystemInfo } from '../../../../shared/protocol.ts'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import type { RateSample } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
  rates: null as RateSample | null,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createReads } = await import('../../../../web/src/sdk/reads.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (path === '/api/extensions/status-line/actions/rates')
      return Response.json({ result: harness.rates })
    if (path === '/api/models') return Response.json({ providers: [], models: [] })
    return harness.server?.handle(path, init) ?? Response.json({ ok: true })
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
    uiState: createUiState(undefined),
    bundle: 'browser-build',
    switched: undefined,
  }
})

import { store } from '../../../../web/src/sdk/client.ts'
import { Connection, GlobalUsage, Tokens } from '../../status.solid.tsx'
import { turnOf } from '../../turns.web.ts'

harness.server = fakeSubscriptions(harness.sources)
const usage = (input: number, output: number, cost: number) => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
})

it('updates the closed usage tooltip in place while usage streams', async ({ onTestFinished }) => {
  store.start()
  onTestFinished(() => store.stop())
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('system', system(1))
  const container = renderSolid(() => <Tokens />)
  const usageOf = (output: number) => ({
    models: { 'claude-x': usage(1200, output, 0.5), 'claude-y': usage(10, 20, 0.1) },
    tools: { search: usage(0, 0, 0.01) },
  })
  const tick = (output: number) =>
    harness.server!.of()!.send('view', {
      conversation: { id: 7 },
      entries: [],
      docs: { 'pi.usage': usageOf(output) },
    } as unknown as StreamedView)
  tick(300)
  await settle()
  flush()
  const tip = container.querySelector('[role="tooltip"]')!
  expect(tip.textContent).toContain('claude-x↑1.2k ↓300')
  const rows = [...tip.querySelectorAll('span')]
  const replaced: Node[] = []
  const observer = new MutationObserver((records) =>
    records.forEach((record) => replaced.push(...record.removedNodes)),
  )
  observer.observe(tip, { childList: true, subtree: true })
  onTestFinished(() => observer.disconnect())

  for (const output of [400, 500, 600]) {
    tick(output)
    await settle()
    flush()
  }

  expect(tip.textContent).toContain('claude-x↑1.2k ↓600')
  expect(replaced.filter((node) => rows.includes(node as HTMLSpanElement))).toEqual([])
})

const sample = (output: number): RateSample => ({
  rates: { input: 0, output, cacheRead: 0, cacheWrite: 0 },
  elapsed: 30,
  totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
})
const system = (
  generation: number,
  build?: string,
  web: Partial<SystemInfo['web']> = {},
  historyCount = 2,
) =>
  ({
    process: {
      url: 'http://127.0.0.1:4747',
      pid: 7,
      node: 'v26.13.1',
      generation,
      startedAt: '2026-01-01T00:00:00Z',
    },
    ...(build && {
      web: { id: 'browser-build', changed: [], ...web },
      build: {
        id: build,
        at: '2026-01-01T00:05:00Z',
        generation,
        changed: [],
        core: 'core1234567890',
        lib: 'lib1234567890',
        extensions: { self: 'self1234567890', 'status-line': 'stat1234567890' },
        history: Array.from({ length: historyCount }, (_, i) => ({
          id: `hist${i}0000000`,
          at: `2026-01-01T00:0${i}:00Z`,
          generation,
          changed: i === 0 ? [] : [`extensions/ext-${i}`],
        })),
      },
    }),
  }) as unknown as SystemInfo

it('follows the rate the server samples every second, and forgets it while the stream is down', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  harness.rates = sample(10)
  store.start()
  onTestFinished(() => store.stop())
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('system', system(1))
  const container = renderSolid(() => <GlobalUsage />)
  const rate = () => container.querySelector('[aria-label="Output token rate"]')?.textContent
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(rate()).toBe('↓10 tok/s')
  expect(harness.server!.reads.at(-1)).toMatchObject({
    read: { extension: 'status-line', action: 'rates' },
    every: 1000,
  })

  harness.rates = sample(20)
  await vi.advanceTimersByTimeAsync(1000)
  flush()
  expect(rate()).toBe('↓20 tok/s')

  stream.drop()
  flush()
  expect(rate()).toBe('↓? tok/s')
  harness.rates = sample(30)
  stream.open()
  stream.send('system', system(2))
  await vi.advanceTimersByTimeAsync(10)
  flush()
  expect(rate()).toBe('↓30 tok/s')
})

it('combines connection and build in one item, hides the hash during rebuilds, and flashes on build change', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  store.start()
  onTestFinished(() => store.stop())
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('system', system(9, '4d48765eb8d1', {}, 10))
  const container = renderSolid(() => <Connection />)
  flush()

  const trigger = () => container.querySelector('[aria-label="Server connection"]')!
  const tip = () => container.querySelector('[role="tooltip"]')!
  expect(trigger().textContent).toContain('live')
  expect(trigger().textContent).toContain('gen 9 · 4d48765')
  expect(trigger().querySelector('.text-brand')).toBeNull()
  expect(tip().textContent).toContain('http://127.0.0.1:4747 · pid 7 · node v26.13.1')
  expect(tip().textContent).toContain('generation 9 · since ')
  expect(tip().textContent).toContain('build 4d48765eb8d1 · core core12345678')
  expect(tip().textContent).toContain('status-line')
  expect(tip().textContent).toContain('stat12345678')
  expect(tip().textContent).not.toContain('gen 9')
  expect(tip().textContent).toContain('hist900')
  expect(tip().textContent).not.toContain('hist100')

  for (const web of [
    { building: true },
    { error: 'boom' },
    { left: [{ file: 'a.tsx', error: 'bad' }] },
    { id: 'next-browser-build' },
  ]) {
    stream.send('system', system(9, '4d48765eb8d1', web))
    flush()
    expect(trigger().textContent).toContain('gen 9')
    expect(trigger().textContent).not.toContain('4d48765')
    expect(tip().textContent).toContain('build 4d48765eb8d1')
  }

  stream.send('system', system(9, '9d7686a8b438'))
  flush()
  expect(trigger().textContent).toContain('gen 9 · 9d7686a')
  expect(trigger().querySelector('.text-brand')?.textContent).toBe('9d7686a')

  await vi.advanceTimersByTimeAsync(4000)
  flush()
  expect(trigger().querySelector('.text-brand')).toBeNull()
})

it('renders token usage and computes turns when usage.cost is missing', async ({
  onTestFinished,
}) => {
  store.start()
  onTestFinished(() => store.stop())
  const stream = harness.sources.at(-1)!
  stream.open()
  stream.send('system', system(1))
  const container = renderSolid(() => <Tokens />)
  const partial = { input: 500, output: 120, cacheRead: 0, cacheWrite: 0, totalTokens: 620 }
  harness.server!.of()!.send('view', {
    conversation: { id: 7 },
    entries: [],
    docs: { 'pi.usage': { models: { 'local-model': partial }, tools: {} } },
  } as unknown as StreamedView)
  await settle()
  flush()

  expect(container.textContent).toContain('↑500')
  expect(container.textContent).toContain('↓120')
  expect(container.querySelector('[role="tooltip"]')!.textContent).toContain('$0.0000')

  const entries = [
    { kind: 'pi.user', model: [{ role: 'user', timestamp: 100 }] },
    { kind: 'pi.assistant', model: [{ role: 'assistant', timestamp: 200, usage: partial }] },
  ] as unknown as StreamedView['entries']
  expect(turnOf(entries, entries[1])).toEqual({
    responses: 1,
    prompt: 500,
    output: 120,
    cost: 0,
    started: 100,
  })
})
