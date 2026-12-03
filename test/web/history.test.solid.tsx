import type { EntryRecord } from '@earendil-works/pi-durable'
import { createRoot, createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { parseConversationId, parseEntryId } from '../../lib/ids.shared.ts'
import { createHistory } from '../../web/src/app/history.solid.tsx'
import { api } from '../../web/src/sdk/client.ts'
import type { Api } from '../../web/src/sdk/api.ts'

vi.mock('../../web/src/sdk/client.ts', () => ({ api: { history: vi.fn<Api['history']>() } }))

it('lets go of history before a row, and pages it back in from there', async () => {
  const id = parseConversationId(4)
  const row = (entry: number) =>
    ({ id: parseEntryId(entry), conversationId: id, kind: 'pi.user' }) as EntryRecord
  const request = vi.mocked(api.history)
  request.mockReset()
  request.mockResolvedValue({
    entries: [16, 15, 14, 13, 12, 11, 10].map(row),
    before: parseEntryId(10),
  })
  const window = (from: number) => Array.from({ length: 5 }, (_, n) => row(from + n))
  const [active, setActive] = createSignal(window(10))
  const [older, setOlder] = createSignal(parseEntryId(10))
  const { history, dispose } = createRoot((cleanup) => ({
    history: createHistory(id, active, older),
    dispose: cleanup,
  }))
  try {
    flush()
    // The window moves on twice: the entries it drops stay as history.
    setActive(window(15))
    setOlder(parseEntryId(15))
    flush()
    setActive(window(20))
    setOlder(parseEntryId(20))
    flush()
    expect(history.history().map((entry) => entry.id)).toEqual([
      10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ])

    history.letGoBefore(parseEntryId(17))
    flush()
    expect(history.history().map((entry) => entry.id)).toEqual([17, 18, 19])
    expect(history.entries()[0].id).toBe(17)
    expect(history.cursor()).toBe(17)
    history.letGoBefore(parseEntryId(17))
    flush()
    expect(history.history()).toHaveLength(3)

    await history.loadEarlier(() => {})
    flush()
    expect(request).toHaveBeenCalledWith(id, 17, expect.any(AbortSignal), undefined)
    expect(history.cursor()).toBe(10)
    expect(history.entries().map((entry) => entry.id)).toEqual([
      10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
    ])

    // Letting go of all of it leaves the view as it opened: paging starts at the window again.
    history.letGoBefore(parseEntryId(20))
    flush()
    expect(history.history()).toEqual([])
    expect(history.cursor()).toBe(20)
  } finally {
    dispose()
  }
})

it('aborts in-flight history gap-fills on cleanup without reporting an error', async () => {
  const id = parseConversationId(4)
  const row = (entry: number) =>
    ({ id: parseEntryId(entry), conversationId: id, kind: 'pi.user' }) as EntryRecord
  const request = vi.mocked(api.history)
  const page = Promise.withResolvers<Awaited<ReturnType<Api['history']>>>()
  request.mockImplementation((_id, _before, signal) => {
    signal?.addEventListener('abort', () => page.reject(signal.reason), { once: true })
    return page.promise
  })
  const [active, setActive] = createSignal([row(120)])
  const [older, setOlder] = createSignal(parseEntryId(100))
  const { history, dispose } = createRoot((cleanup) => ({
    history: createHistory(id, active, older),
    dispose: cleanup,
  }))
  try {
    flush()
    setActive([row(600)])
    setOlder(parseEntryId(500))
    flush()
    expect(request).toHaveBeenCalledWith(id, 500, expect.any(AbortSignal), 121)
    expect(request.mock.calls[0][2]?.aborted).toBe(false)
  } finally {
    dispose()
  }
  expect(request.mock.calls[0][2]?.aborted).toBe(true)
  await expect(page.promise).rejects.toMatchObject({ name: 'AbortError' })
  flush()
  expect(history.error()).toBe('')
})
