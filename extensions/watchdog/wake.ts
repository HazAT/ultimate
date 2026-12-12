import { every as everyTick } from '../../lib/timers.shared.ts'

export interface Wake {
  asleep(from: number, to: number): boolean
  start(): () => void
}

export const TICK_MS = 5_000
export const LATE_MS = 30_000
export const SETTLE_MS = 60_000
const KEPT_SUSPENSIONS = 32

export function createWake({
  now = Date.now,
  every = (tick: () => void) => everyTick(TICK_MS, tick, { unref: true }),
}: {
  now?: () => number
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
