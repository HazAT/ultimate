import { EventEmitter } from 'node:events'
import type { FSWatcher } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { retryWatch } from '../lib/watch.ts'
import { onWatchesDown, trackedWatch, watchesDown } from '../server/watches.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const emfile = () => new Error('EMFILE: too many open files, watch')
function watchers() {
  const opened: EventEmitter[] = []
  const closed = vi.fn<() => void>()
  const open = vi.fn<() => FSWatcher>(() => {
    const watcher = Object.assign(new EventEmitter(), { close: closed })
    opened.push(watcher)
    return watcher as unknown as FSWatcher
  })
  return { opened, closed, open }
}

it('re-opens a failed watch with backoff, logs one line per outage and recovers once a reopen holds', () => {
  const { opened, closed, open } = watchers()
  const report = vi.fn<(message: string, error: Error) => void>()
  const state = vi.fn<(error: Error | undefined) => void>()
  const watching = retryWatch('/project/.ultimate', open, state, report)
  try {
    opened[0].emit('error', emfile())
    expect(closed).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(999)
    expect(open).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(open).toHaveBeenCalledTimes(2)

    opened[1].emit('error', emfile())
    open.mockImplementationOnce(() => {
      throw emfile()
    })
    vi.advanceTimersByTime(2000)
    expect(open).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(3999)
    expect(open).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(1)
    expect(open).toHaveBeenCalledTimes(4)
    expect(state.mock.calls.every(([error]) => error)).toBe(true)
    vi.advanceTimersByTime(8000)
    expect(state).toHaveBeenLastCalledWith(undefined)
    expect(report).toHaveBeenCalledOnce()

    opened[2].emit('error', emfile())
    expect(report).toHaveBeenCalledTimes(2)
    watching.close()
    vi.runAllTimers()
    expect(open).toHaveBeenCalledTimes(4)
  } finally {
    watching.close()
  }
})

it('shows one notice while a tracked watch is down and clears it on recovery or close', () => {
  const { opened, open } = watchers()
  const noticesChanged = vi.fn<() => void>()
  const stopListening = onWatchesDown(noticesChanged)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const first = trackedWatch('/project/.ultimate', open)
  const second = trackedWatch('/user/.ultimate', open)
  try {
    opened[0].emit('error', emfile())
    expect(watchesDown()).toEqual([
      expect.stringMatching(
        /^Cannot watch \/project\/\.ultimate \(EMFILE: too many open files, watch\): /,
      ),
    ])
    vi.advanceTimersByTime(1000 + 2000)
    expect(watchesDown()).toEqual([])
    opened[1].emit('error', emfile())
    expect(watchesDown()).toHaveLength(1)
    second.close()
    expect(watchesDown()).toEqual([])
    expect(noticesChanged).toHaveBeenCalledTimes(4)
    expect(log).toHaveBeenCalledTimes(2)
  } finally {
    first.close()
    second.close()
    stopListening()
    log.mockRestore()
  }
})
