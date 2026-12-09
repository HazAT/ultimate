import type { FSWatcher } from 'node:fs'
import { deadline, retryAfter } from './timers.shared.ts'
import type { Cancel } from './timers.shared.ts'

export interface Watching {
  close(): void
}
export type WatchState = (error: Error | undefined) => void
export type WatchDirectory = (
  directory: string,
  open: () => FSWatcher,
  onState?: WatchState,
) => Watching

const firstRetryMs = 1000
const longestRetryMs = 60_000

export function retryWatch(
  directory: string,
  open: () => FSWatcher,
  onState: WatchState = () => {},
  report: (message: string, error: Error) => void = console.error,
): Watching {
  let delayMs = firstRetryMs
  let outage = false
  let watcher: FSWatcher | undefined
  let pending: Cancel | undefined
  const failed = (error: Error) => {
    pending?.()
    watcher?.close()
    watcher = undefined
    if (!outage) report(`Cannot watch ${directory}:`, error)
    outage = true
    onState(error)
    pending = retryAfter(delayMs, reopen)
    delayMs = Math.min(delayMs * 2, longestRetryMs)
  }
  const recovered = () => {
    pending = undefined
    outage = false
    delayMs = firstRetryMs
    onState(undefined)
  }
  const attach = () => {
    const current = open()
    current.on('error', (error) => {
      if (watcher === current) failed(error)
    })
    watcher = current
  }
  const reopen = () => {
    try {
      attach()
    } catch (error) {
      failed(error instanceof Error ? error : new Error(String(error)))
      return
    }
    pending = deadline(delayMs, recovered)
  }
  attach()
  return {
    close() {
      pending?.()
      pending = undefined
      watcher?.close()
      watcher = undefined
    },
  }
}
