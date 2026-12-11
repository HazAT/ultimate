import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { git } from '../../lib/git.ts'
import { createSystem } from '../../server/system.ts'
import type { Watch } from '../../server/extensions.ts'
import type { PreparedHost } from '../../server/harness.ts'
import { removeTemp, temp, until } from '../helpers.ts'

let home: string
afterEach(() => removeTemp(home))

it('reports a new HEAD after a commit that only touches files no source watcher reports', async () => {
  home = await temp()
  const root = join(home, 'clone')
  await mkdir(join(root, '.ultimate/archive'), { recursive: true })
  await git(root, 'init', '-q', '-b', 'main')
  await git(
    root,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'a',
  )
  const host = {
    ultimateRoot: root,
    projectRoot: root,
    userHome: join(home, 'user'),
    database: join(home, 'db.sqlite'),
    build: () => ({ id: 'test' }),
    draining: () => undefined,
    modelRuntime: { refresh: async () => {} },
  } as unknown as PreparedHost
  const viteIgnoresGitAndThisCommitTouchesNothingElseWatched: Watch = (attach) =>
    attach({ add: () => {}, on: () => {}, off: () => {} } as unknown as Parameters<
      Parameters<Watch>[0]
    >[0])
  const registry = Object.assign(() => [], { diagnostics: async () => [] })
  const system = await createSystem(
    host,
    viteIgnoresGitAndThisCommitTouchesNothingElseWatched,
    'http://127.0.0.1:0',
    registry,
    () => {},
  )
  try {
    const before = system.current().code.sha
    await writeFile(join(root, '.ultimate/archive/note.md'), 'archived\n')
    await git(root, 'add', '.')
    await git(
      root,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '-m',
      'b',
    )
    const after = await git(root, 'rev-parse', '--short', 'HEAD')
    expect(after).not.toBe(before)
    await until(() => system.current().code.sha === after, 10_000)
  } finally {
    await system.close()
  }
})
