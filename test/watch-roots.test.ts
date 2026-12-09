import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'

const fs = vi.hoisted(() => ({
  present: new Set<string>(),
  existsSync: (path: string) => path !== '/project/.ultimate' || fs.present.has(path),
  watch: vi.fn<() => EventEmitter>(),
}))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: fs.existsSync,
  watch: fs.watch,
}))

import { retryWatch } from '../lib/watch.ts'
import { watchRoots } from '../server/watch-roots.ts'

const watcher = () => Object.assign(new EventEmitter(), { close: vi.fn<() => void>() })

it('reports a root watcher error, closes only the failed watcher and finds a root that appeared once it recovers', () => {
  vi.useFakeTimers()
  const failing = watcher()
  const other = watcher()
  const failedClose = failing.close
  const otherClose = other.close
  fs.watch.mockReturnValueOnce(failing).mockReturnValueOnce(other).mockReturnValue(watcher())
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const appeared = vi.fn<(root: string) => void>()
  const stop = watchRoots(['/project/.ultimate', '/user/.ultimate'], appeared, retryWatch)
  try {
    const error = new Error('ENOSPC: inotify watch limit reached')
    failing.emit('error', error)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('/project'), error)
    expect(failedClose).toHaveBeenCalledOnce()
    expect(otherClose).not.toHaveBeenCalled()
    fs.present.add('/project/.ultimate')
    vi.advanceTimersByTime(1000 + 2000)
    expect(appeared).toHaveBeenCalledWith('/project/.ultimate')
  } finally {
    stop()
    log.mockRestore()
    vi.useRealTimers()
  }
})
