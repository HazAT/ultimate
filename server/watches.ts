import type { FSWatcher } from 'node:fs'
import { retryWatch } from '../lib/watch.ts'
import type { Watching, WatchState } from '../lib/watch.ts'

const down = new Map<Watching, string>()
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((listener) => listener())

export function watchesDown(): string[] {
  if (down.size === 0) return []
  return [
    `Cannot watch ${[...new Set(down.values())].join(', ')}: changes there do not reload until watching recovers, retried with backoff. If it persists, free file handles: close other file watchers or raise the open-file limit.`,
  ]
}

export function onWatchesDown(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function trackedWatch(
  directory: string,
  open: () => FSWatcher,
  onState: WatchState = () => {},
): Watching {
  const watching = retryWatch(directory, open, (error) => {
    if (error) down.set(handle, `${directory} (${error.message})`)
    else down.delete(handle)
    changed()
    onState(error)
  })
  const handle: Watching = {
    close() {
      watching.close()
      if (down.delete(handle)) changed()
    },
  }
  return handle
}
