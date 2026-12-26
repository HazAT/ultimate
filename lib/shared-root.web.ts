import { createRoot, getOwner, onCleanup, runWithOwner } from 'solid-js'

export function createShared<T>(factory: () => T): () => T {
  let refs = 0
  let current: { value: T; dispose: () => void } | undefined
  return () => {
    current ??= runWithOwner(null, () => createRoot((dispose) => ({ value: factory(), dispose })))
    if (getOwner()) {
      refs++
      onCleanup(() => {
        if (--refs > 0) return
        current?.dispose()
        current = undefined
      })
    }
    return current.value
  }
}
