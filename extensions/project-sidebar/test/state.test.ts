import { mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { changeLayout, layoutPath, parseMutation, readLayout, snapshot } from '../state.ts'
import type { Project } from '../types.ts'
import { temp } from '../../../test/helpers.ts'

const projects: Project[] = [
  { id: '/alpha', name: 'alpha', current: true, url: 'http://127.0.0.1:4747' },
  { id: '/beta', name: 'beta', current: false },
  { id: '/gamma', name: 'gamma', current: false },
]
const known = new Set(projects.map(({ id }) => id))
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aIh0AAAAASUVORK5CYII='

async function layoutFixture() {
  const path = layoutPath(await temp())
  return {
    change: async (args: unknown) =>
      changeLayout(path, parseMutation(args), known, new AbortController().signal),
    read: () => readLayout(path),
  }
}

test('persists section edits, project order and replace/reset appearance', async () => {
  const { change, read } = await layoutFixture()
  expect(snapshot(await read(), projects).layout.sections[0].projects).toEqual([
    '/alpha',
    '/beta',
    '/gamma',
  ])
  const {
    sections: [, { id }],
  } = await change({ type: 'section-add', title: ' Work ' })
  await change({ type: 'section-rename', id, title: 'Active' })
  await change({ type: 'move', project: '/gamma', section: id })
  await change({ type: 'move', project: '/beta', section: id, before: '/gamma' })
  await change({ type: 'appearance', project: '/beta', color: '#aaccff', icon: png })
  const arranged = snapshot(await read(), projects)
  expect(arranged.layout.sections).toEqual([
    { id: 'default', title: '', projects: ['/alpha'] },
    { id, title: 'Active', projects: ['/beta', '/gamma'] },
  ])
  expect(arranged.layout.appearance['/beta']).toEqual({ color: '#aaccff', icon: png })
  expect(arranged.projects).toEqual(projects)

  await expect(change({ type: 'section-remove', id: 'default' })).rejects.toThrow(
    'cannot be removed',
  )
  await expect(change({ type: 'section-rename', id: 'default', title: 'Other' })).rejects.toThrow(
    'cannot be renamed',
  )
  await expect(
    change({ type: 'appearance', project: '/beta', color: '#abcdef\n' }),
  ).rejects.toThrow('#RRGGBB')
  await expect(
    change({ type: 'appearance', project: '/beta', icon: 'data:image/svg+xml;base64,PHN2Zz4=' }),
  ).rejects.toThrow('PNG, JPEG or WebP')
  await expect(
    change({ type: 'appearance', project: '/beta', icon: 'data:image/png;base64,PHN2Zz4=' }),
  ).rejects.toThrow('raster data')
  await change({ type: 'appearance', project: '/beta', color: '#ffccaa' })
  expect((await read()).appearance['/beta']).toEqual({ color: '#ffccaa' })
  await change({ type: 'appearance', project: '/beta' })
  await change({ type: 'move', project: '/gamma', section: id, before: '/beta' })
  await change({ type: 'section-remove', id })
  const removed = snapshot(await read(), projects)
  expect(removed.layout.appearance).toEqual({})
  expect(removed.layout.sections).toEqual([
    { id: 'default', title: '', projects: ['/alpha', '/gamma', '/beta'] },
  ])
  expect(removed.projects).toEqual([projects[0], projects[2], projects[1]])
})

test('concurrent layout patches preserve each other', async () => {
  const { change, read } = await layoutFixture()
  const {
    sections: [, { id }],
  } = await change({ type: 'section-add', title: 'Work' })
  await Promise.all([
    change({ type: 'pin', pinned: true }),
    change({ type: 'move', project: '/alpha', section: id }),
    change({ type: 'appearance', project: '/beta', color: '#abcdef' }),
  ])
  expect(await read()).toEqual({
    pinned: true,
    sections: [
      { id: 'default', title: '', projects: ['/beta', '/gamma'] },
      { id, title: 'Work', projects: ['/alpha'] },
    ],
    appearance: { '/beta': { color: '#abcdef' } },
  })
})

test('pinning a registered directory whose name contains a tab preserves fresh reads and edits', async () => {
  const userHome = await temp()
  const folder = join(userHome, 'project\tname')
  await mkdir(folder)
  const root = await realpath(folder)
  const file = layoutPath(userHome)
  const signal = new AbortController().signal
  const registered = new Set([root])
  await changeLayout(file, parseMutation({ type: 'pin', pinned: true }), registered, signal)
  expect(await readLayout(file)).toEqual({
    pinned: true,
    sections: [{ id: 'default', title: '', projects: [root] }],
    appearance: {},
  })
  await changeLayout(
    file,
    parseMutation({ type: 'appearance', project: root, color: '#abcdef' }),
    registered,
    signal,
  )
  expect((await readLayout(file)).appearance[root]).toEqual({ color: '#abcdef' })
})
