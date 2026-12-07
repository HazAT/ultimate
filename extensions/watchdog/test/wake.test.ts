import { afterEach, expect, it, vi } from 'vitest'
import { createWake, LATE_MS, SETTLE_MS, TICK_MS } from '../wake.ts'

afterEach(() => {
  vi.useRealTimers()
})

function clock() {
  let now = 1_000_000
  let tick = () => {}
  const wake = createWake({
    now: () => now,
    resolve: async () => {},
    every: (next) => {
      tick = next
      return () => {}
    },
  })
  return {
    wake,
    now: () => now,
    awake: (ms: number) => {
      const end = now + ms
      while (now < end) {
        now = Math.min(end, now + TICK_MS)
        tick()
      }
    },
    suspend: (ms: number) => {
      now += ms
    },
    tick: () => tick(),
  }
}

it('notices a suspension by a tick that came late, and treats the host as asleep until the network settled', () => {
  const c = clock()
  c.wake.start()
  c.awake(10 * 60_000)
  expect(c.wake.asleep(c.now() - 10 * 60_000, c.now())).toBe(false)
  const before = c.now()
  c.suspend(2 * 60 * 60_000)
  expect(c.wake.asleep(c.now(), c.now())).toBe(true)
  c.tick()
  const resumed = c.now()
  expect(c.wake.asleep(c.now(), c.now())).toBe(true)
  c.awake(SETTLE_MS)
  expect(c.wake.asleep(c.now(), c.now())).toBe(true)
  c.awake(TICK_MS)
  expect(c.wake.asleep(c.now(), c.now())).toBe(false)
  expect(c.wake.asleep(before - 60_000, before + 1)).toBe(true)
  expect(c.wake.asleep(resumed + SETTLE_MS + 1, c.now())).toBe(false)
})

it('does not read a tick that is only a little late as a suspension', () => {
  const c = clock()
  c.wake.start()
  c.suspend(TICK_MS + LATE_MS)
  c.tick()
  expect(c.wake.asleep(0, c.now())).toBe(false)
})

it('stops reading the host as asleep once stopped', () => {
  const c = clock()
  const stop = c.wake.start()
  c.suspend(60 * 60_000)
  expect(c.wake.asleep(c.now(), c.now())).toBe(true)
  stop()
  expect(c.wake.asleep(c.now(), c.now())).toBe(false)
})

it('reads the network as up when the provider host resolves, and down when it fails or hangs; a local process needs no network', async () => {
  const names: string[] = []
  let answer: () => Promise<unknown> = async () => {}
  const wake = createWake({
    resolve: (name) => {
      names.push(name)
      return answer()
    },
    every: () => () => {},
  })
  expect(await wake.online(undefined)).toBe(true)
  expect(await wake.online('not a url')).toBe(true)
  expect(await wake.online('process://claude-code')).toBe(true)
  expect(await wake.online('https://proxy.example.test/v1')).toBe(true)
  answer = async () => {
    throw new Error('getaddrinfo ENOTFOUND proxy.example.test')
  }
  expect(await wake.online('https://proxy.example.test/v1')).toBe(false)
  vi.useFakeTimers()
  answer = () => new Promise(() => {})
  const hanging = wake.online('https://proxy.example.test/v1')
  await vi.advanceTimersByTimeAsync(5_000)
  expect(await hanging).toBe(false)
  expect(names).toEqual(['proxy.example.test', 'proxy.example.test', 'proxy.example.test'])
})
