import { lookup } from 'node:dns/promises'
import { every as everyTick, within } from '../../lib/timers.shared.ts'

export interface Wake {
  asleep(from: number, to: number): boolean
  online(url: string | undefined): Promise<boolean>
  start(): () => void
}

export const TICK_MS = 5_000
export const LATE_MS = 30_000
export const SETTLE_MS = 60_000
const PROBE_MS = 5_000
const KEPT_SUSPENSIONS = 32

const NETWORK_SCHEMES = ['http:', 'https:', 'ws:', 'wss:']
const networkHostOf = (url: string | undefined) => {
  try {
    const parsed = new URL(url ?? '')
    return NETWORK_SCHEMES.includes(parsed.protocol) ? parsed.hostname : ''
  } catch {
    return ''
  }
}

export function createWake({
  now = Date.now,
  resolve = (host: string) => lookup(host),
  every = (tick: () => void) => everyTick(TICK_MS, tick, { unref: true }),
}: {
  now?: () => number
  resolve?: (host: string) => Promise<unknown>
  every?: (tick: () => void) => () => void
} = {}): Wake {
  const suspensions: { from: number; to: number }[] = []
  let lastTick: number | undefined
  const tickCameLate = (at: number) => lastTick !== undefined && at - lastTick > TICK_MS + LATE_MS
  const tick = () => {
    const at = now()
    if (tickCameLate(at)) {
      suspensions.push({ from: lastTick!, to: at })
      suspensions.splice(0, suspensions.length - KEPT_SUSPENSIONS)
    }
    lastTick = at
  }
  return {
    asleep(from, to) {
      const resumingNow = to >= (lastTick ?? Infinity) && tickCameLate(now())
      return (
        resumingNow ||
        suspensions.some((suspension) => suspension.from <= to && suspension.to + SETTLE_MS >= from)
      )
    },
    async online(url) {
      const host = networkHostOf(url)
      if (!host) return true
      return within(PROBE_MS, resolve(host), () => new Error(`${host} did not resolve`)).then(
        () => true,
        () => false,
      )
    },
    start() {
      tick()
      const stop = every(tick)
      return () => {
        stop()
        lastTick = undefined
      }
    },
  }
}
