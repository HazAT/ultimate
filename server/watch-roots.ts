import { existsSync, watch } from 'node:fs'
import { dirname } from 'node:path'
import { isMissing } from '../lib/errors.shared.ts'
import type { WatchDirectory, Watching } from '../lib/watch.ts'

export function watchRoots(
  roots: string[],
  appeared: (root: string) => void,
  watchDirectory: WatchDirectory,
) {
  const cleanups = roots.map((root) => {
    let closed = false
    let present = existsSync(root)
    let watcher: Watching
    let watchedAncestor: string | undefined
    const attach = () => {
      let ancestor = dirname(root)
      while (!existsSync(ancestor)) ancestor = dirname(ancestor)
      const nearestExistingAncestorChanged = ancestor !== watchedAncestor
      if (nearestExistingAncestorChanged) {
        watcher?.close()
        for (;;) {
          try {
            const directory = ancestor
            watcher = watchDirectory(
              directory,
              () =>
                watch(directory, () => {
                  if (!closed) attach()
                }),
              (error) => {
                if (!error && !closed) attach()
              },
            )
            watchedAncestor = directory
            break
          } catch (error) {
            if (!isMissing(error)) throw error
            ancestor = dirname(ancestor)
          }
        }
      }
      const next = existsSync(root)
      if (next && !present) appeared(root)
      present = next
    }
    attach()
    return () => {
      closed = true
      watcher.close()
    }
  })
  return () => cleanups.forEach((close) => close())
}
