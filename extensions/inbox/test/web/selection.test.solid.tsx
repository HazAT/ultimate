import { createSignal, flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { SELECTED, UNLOADED } from '../../items.web.ts'
import type { Entry, Selection, SelectionView } from '../../items.web.ts'
import { LOAD_SETTLE_MS, useSelection } from '../../selection.solid.tsx'

const harness = vi.hoisted(() => ({ writes: [] as unknown[], failures: 0, rejections: 0 }))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  return {
    store: { getState: () => ({}), subscribe: () => undefined },
    uiState: createUiState(
      async (request) => {
        harness.writes.push(request.ops[0].value)
        if (harness.failures < harness.rejections) throw new Error('server down')
        return { ok: true, rev: harness.writes.length }
      },
      { delayMs: 0, onError: () => harness.failures++ },
    ),
  }
})

import { uiState } from '../../../../web/src/sdk/client.ts'

const entry = (key: string, at: number) => ({ key, at }) as Entry
const [a, b] = [entry('a', 10), entry('b', 20)]

function load(initialLoaded = true) {
  let show!: (entries: Entry[]) => void
  let setLoaded!: (ready: boolean) => void
  let choose!: (next: Selection) => void
  let readView!: () => SelectionView
  function Probe() {
    const [entries, setEntries] = createSignal<Entry[]>([])
    const [loaded, updateLoaded] = createSignal(initialLoaded)
    show = setEntries
    setLoaded = updateLoaded
    const state = useSelection(entries, loaded)
    choose = state.setSelected
    readView = state.view
    return null
  }
  renderSolid(() => <Probe />)
  const settled = async () => {
    flush()
    await uiState.flush()
    flush()
  }
  return {
    show: (entries: Entry[]) => {
      show(entries)
      return settled()
    },
    setLoaded: (ready: boolean) => {
      setLoaded(ready)
      return settled()
    },
    choose: (next: Selection) => {
      choose(next)
      return settled()
    },
    view: () => readView(),
  }
}

beforeEach(() => {
  Object.assign(harness, { writes: [], failures: 0, rejections: 0 })
  uiState.restarted()
  uiState.receive({ [SELECTED]: null })
  flush()
})

it('sends a rejected handoff or repair of a late link’s age once, not in a loop', async () => {
  const page = load()
  harness.rejections = 4
  uiState.receive({ [SELECTED]: { key: 'b', at: 20, open: true } })
  await page.show([a])
  await page.show([a])
  expect(harness.writes).toEqual([{ key: 'a', at: 10, open: true }])

  uiState.receive({ [SELECTED]: { key: 'b', at: UNLOADED, open: true } })
  await page.show([a, b])
  await page.show([a, b])
  expect(harness.writes.slice(1)).toEqual([{ key: 'b', at: 20, open: true }])
  expect(harness.failures).toBe(2)
})

it('repairs a second link and hands off a returning entry again each time', async () => {
  const page = load()
  uiState.receive({ [SELECTED]: { key: 'b', at: UNLOADED, open: true } })
  await page.show([a, b])
  await page.choose({ key: 'a', at: 10, open: true })
  await page.choose({ key: 'b', at: UNLOADED, open: true })
  await page.show([a, b])
  expect(uiState.get(SELECTED)).toEqual({ key: 'b', at: 20, open: true })

  await page.show([a])
  await page.show([a, b])
  await page.choose({ key: 'b', at: 20, open: true })
  await page.show([a])
  expect(harness.writes.filter((value) => (value as Selection)?.key === 'a')).toHaveLength(3)
  expect(uiState.get(SELECTED)).toEqual({ key: 'a', at: 10, open: true })
})

it('does not overwrite a stored selection before delayed providers settle, and respects deliberate picks', async () => {
  const page = load(false)
  uiState.receive({ [SELECTED]: { key: 'b', at: 20, open: true } })
  await page.show([a])
  expect(harness.writes).toEqual([])
  expect(uiState.get(SELECTED)).toEqual({ key: 'b', at: 20, open: true })
  expect(page.view()).toEqual({ kind: 'loading', key: 'b' })

  await page.show([a, b])
  await page.setLoaded(true)
  expect(harness.writes).toEqual([])
  expect(page.view()).toEqual({ kind: 'item', entry: b })

  await page.setLoaded(false)
  uiState.receive({ [SELECTED]: { key: 'b', at: UNLOADED, open: true } })
  await page.show([a])
  expect(page.view()).toEqual({ kind: 'loading', key: 'b' })

  await page.choose({ key: 'a', at: 10, open: true })
  expect(page.view()).toEqual({ kind: 'item', entry: a })
  await page.show([a, b])
  await page.setLoaded(true)
  expect(uiState.get(SELECTED)).toEqual({ key: 'a', at: 10, open: true })
  expect(page.view()).toEqual({ kind: 'item', entry: a })
})

it('stops loading after the settle deadline so a stalled provider never spins forever', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })

  const page = load(false)
  uiState.receive({ [SELECTED]: { key: 'missing:1', at: UNLOADED, open: true } })
  await page.show([a])
  expect(page.view()).toEqual({ kind: 'loading', key: 'missing:1' })

  await vi.advanceTimersByTimeAsync(LOAD_SETTLE_MS)
  flush()
  expect(page.view()).toEqual({ kind: 'missing', key: 'missing:1' })
  expect(harness.writes).toEqual([])

  await page.setLoaded(true)
  await page.setLoaded(false)
  uiState.receive({ [SELECTED]: { key: 'b', at: 20, open: true } })
  await page.show([a])
  expect(page.view()).toEqual({ kind: 'loading', key: 'b' })

  await vi.advanceTimersByTimeAsync(LOAD_SETTLE_MS)
  flush()
  await uiState.flush()
  expect(uiState.get(SELECTED)).toEqual({ key: 'a', at: 10, open: true })
  expect(page.view()).toEqual({ kind: 'item', entry: a })
})
