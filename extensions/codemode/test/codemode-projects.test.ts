import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { actions } from '../server.ts'
import { readProject } from '../projects.ts'
import { machineHostname } from '../../../lib/machine.ts'
import { join } from 'node:path'
import { writeJson } from '../../../lib/json-file.ts'
import { locate } from '../../../lib/remote.ts'
import { temp, createTestExtensionHost } from '../../../test/helpers.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { Metadata } from '../../../server/metadata.ts'

it('stops a remote read when its call is cancelled', async () => {
  let asked!: () => void
  const reached = new Promise<void>((resolve) => (asked = resolve))
  // Never answers: only the caller's signal can end the request.
  const server = createServer(() => asked())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const host = createTestExtensionHost({
      projects: async () => [
        { name: 'ultimate', current: true },
        { name: 'poe2-rust', current: false, running: { url } },
      ],
    })
    const controller = new AbortController()
    const read = readProject(host, { project: 'poe2-rust' }, 'trace', [], controller.signal)
    await reached
    controller.abort()
    await expect(read).rejects.toThrow('poe2-rust on this machine did not answer')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

it('caps an answer at 1 MiB of encoded JSON, counting multibyte characters as bytes', async () => {
  // 400k three-byte characters: under 1 Mi characters, over 1 MiB.
  const big = [{ name: '€'.repeat(400_000) }]
  const host = createTestExtensionHost({
    trace: { query: () => big, tree: () => [] },
  })
  const ctx = { host, signal: new AbortController().signal } as ActionContext
  await expect(actions.read({ op: 'trace', args: [] }, ctx)).rejects.toThrow('larger than 1 MiB')
})

it('limits conversation listings before enforcing the 1 MiB response cap', async () => {
  const items = Array.from({ length: 5000 }, (_, index) => ({ id: index + 1 }))
  const cwd = `/workspace/${'x'.repeat(240)}`
  const host = createTestExtensionHost({
    conversations: () => items.map(({ id }) => ({ id, cwd, busy: false })),
    uiState: async () => ({}),
    harness: () => ({
      watchTaskGraph: async () => ({ stop: async () => {}, value: { tasks: {} } }),
      snapshot: async () => undefined,
      commit: async (read: (tx: unknown) => unknown) =>
        read({ scanConversations: () => ({ items }) }),
    }),
  })
  const ctx = { host, signal: new AbortController().signal } as ActionContext
  await expect(actions.read({ op: 'conversations', args: [] }, ctx)).rejects.toThrow(
    'larger than 1 MiB',
  )
  expect(await actions.read({ op: 'conversations', args: [{ limit: 1 }] }, ctx)).toEqual([
    expect.objectContaining({ id: 5000, cwd }),
  ])
})

it("answers another project's read of an exported document, and refuses an unknown kind", async () => {
  const todos = { definition: { kind: 'todos', initial: () => ({ next: 1, items: [] }) } }
  const host = createTestExtensionHost({
    doc: (kind: string) => (kind === 'todos' ? todos : undefined),
    metadata: Metadata,
    harness: () => ({
      snapshot: async (_doc: unknown, id: number) => (id === 1 ? { next: 2, items: [1] } : null),
    }),
  })
  const ctx = { host, signal: new AbortController().signal } as ActionContext
  expect(await actions.read({ op: 'doc', args: ['todos', 1] }, ctx)).toEqual({
    next: 2,
    items: [1],
  })
  expect(await actions.read({ op: 'doc', args: ['todos', 4] }, ctx)).toEqual({ next: 1, items: [] })
  await expect(actions.read({ op: 'doc', args: ['nope', 1] }, ctx)).rejects.toThrow(
    'Unknown conversation document: nope',
  )
})

it('reaches another machine at the address the user set in remotes, with no cloud', async () => {
  const userHome = await temp()
  await writeJson(join(userHome, '.ultimate/settings.json'), {
    remotes: {
      laptop: {
        Ultimate: 'https://laptop.tail.ts.net:4747',
        blog: 'https://laptop.tail.ts.net:4748',
      },
      desktop: { blog: 'https://desktop.tail.ts.net:4747' },
    },
  })
  const host = createTestExtensionHost({
    userHome,
    notice: () => {},
    projects: async () => [{ name: 'ultimate', current: true }],
    invoke: async () => [],
  })
  // The project runs here too, so it answers here, unless the other machine is named.
  expect(await locate(host, 'ultimate')).toEqual({ current: true })
  expect(await locate(host, 'ultimate', 'laptop')).toEqual({
    url: 'https://laptop.tail.ts.net:4747',
    label: 'Ultimate on laptop',
    name: 'Ultimate',
    machine: 'laptop',
  })
  expect(await locate(host, 'ultimate', machineHostname())).toEqual({ current: true })
  // A project listed on several machines needs one named.
  await expect(locate(host, 'blog')).rejects.toThrow(
    'blog runs on laptop, desktop; name the machine',
  )
  expect(await locate(host, 'blog', 'desktop')).toMatchObject({ machine: 'desktop' })
  await expect(locate(host, 'shop', 'laptop')).rejects.toThrow('Unknown project shop on laptop')
})

it('finds a project missing from remotes in the project list of a machine remotes names', async () => {
  const userHome = await temp()
  await writeJson(join(userHome, '.ultimate/settings.json'), {
    remotes: { laptop: { ultimate: 'https://laptop.tail.ts.net:4747' } },
  })
  const listed = [
    { name: 'ultimate', url: 'http://127.0.0.1:4747', current: true },
    { name: 'blog', url: 'https://laptop.tail.ts.net:4749', current: false, machine: 'laptop' },
  ]
  const host = createTestExtensionHost({
    userHome,
    notice: () => {},
    projects: async () => [{ name: 'ultimate', current: true }],
    invoke: async (name: string, action: string) =>
      name === 'projects' && action === 'list' ? listed : undefined,
  })
  expect(await locate(host, 'blog')).toEqual({
    url: 'https://laptop.tail.ts.net:4749',
    label: 'blog on laptop',
    name: 'blog',
    machine: 'laptop',
  })
  await expect(locate(host, 'blog', 'desktop')).rejects.toThrow(
    'Unknown project blog on desktop. Known: ultimate, blog',
  )
  await expect(locate(host, 'shop')).rejects.toThrow('Unknown project shop. Known: ultimate, blog')
})

it('names what is known when no remotes are set, and refuses an ambiguous or stopped local project', async () => {
  const host = (projects: { name: string; root?: string; current: boolean }[]) =>
    createTestExtensionHost({
      userHome: '/nonexistent',
      notice: () => {},
      projects: async () => projects,
    })
  const here = { name: 'ultimate', root: '/p/ultimate', current: true }
  await expect(locate(host([here]), 'blog')).rejects.toThrow('remotes in user settings')
  await expect(
    locate(host([here, { name: 'blog', root: '/p/blog', current: false }]), 'blog'),
  ).rejects.toThrow('blog is not running on this machine; start it to query it')
  await expect(
    locate(
      host([
        here,
        { name: 'poe2-rust', root: '/a/poe2-rust', current: false },
        { name: 'poe2-rust', root: '/b/poe2-rust', current: false },
      ]),
      'poe2-rust',
    ),
  ).rejects.toThrow(
    'poe2-rust names 2 projects on this machine: /a/poe2-rust, /b/poe2-rust; use its key',
  )
})

it('reads a project listed on several machines from the one the read names', async () => {
  const server = createServer((_request, response) =>
    response
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ result: ['from desktop'] })),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const userHome = await temp()
    await writeJson(join(userHome, '.ultimate/settings.json'), {
      remotes: {
        laptop: { blog: 'http://127.0.0.1:1' },
        desktop: { blog: `http://127.0.0.1:${(server.address() as AddressInfo).port}` },
      },
    })
    const host = createTestExtensionHost({
      userHome,
      notice: () => {},
      projects: async () => [{ name: 'ultimate', current: true }],
    })
    expect(await readProject(host, { project: 'blog', machine: 'desktop' }, 'trace', [])).toEqual({
      value: ['from desktop'],
    })
  } finally {
    server.close()
  }
})

it("reads agent definitions through the read action, so another project's read can ask for them", async () => {
  const root = await temp('agents')
  const host = createTestExtensionHost({
    ultimateRoot: root,
    projectRoot: root,
    userHome: root,
    resource: (_key: string, make: () => unknown) => make(),
    modelRuntime: { getAvailableSnapshot: () => 0 },
  })
  const ctx = { host, signal: new AbortController().signal } as ActionContext
  const result = (await actions.read({ op: 'agents', args: [] }, ctx)) as { definitions: unknown[] }
  expect(Array.isArray(result.definitions)).toBe(true)
})
