import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { machineHostname } from '../../../lib/machine.ts'
import { list } from '../server.ts'
import { temp, createTestExtensionHost } from '../../../test/helpers.ts'

it('lists running projects with each one’s stats from its status, this one’s too, and one that fails without them', async () => {
  const asked: unknown[] = []
  const other = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk))
    request.on('end', () => {
      asked.push(JSON.parse(body))
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          result: {
            busy: 2,
            idle: 4,
            questions: { count: 1 },
            failures: [{}],
            providers: [null, { provider: 'a', state: 'ok' }, { provider: 'b', state: 'failing' }],
            head: { behind: 3 },
            extensions: [{ name: 'x' }, { name: 'y', error: 'SyntaxError' }],
          },
        }),
      )
    })
  })
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}`
  const userHome = await temp('ultimate-projects-')
  const invoked: unknown[] = []
  const host = createTestExtensionHost({
    userHome,
    // The rail polls this list while shown: it must not read every project's conversations.
    projects: async (options) => {
      expect(options).toEqual({ conversations: false })
      return [
        { name: 'down', current: false, running: { pid: 1, url: 'http://127.0.0.1:1' } },
        { name: 'stopped', current: false },
        { name: 'here', current: true },
        { name: 'other', current: false, running: { pid: 3, url } },
      ]
    },
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async (...call: unknown[]) => {
      invoked.push(call.slice(0, 3))
      return { busy: 1, idle: 0, questions: { count: 3 }, extensions: [] }
    },
  })
  try {
    // Without a Tailscale registry nothing is on the tailnet.
    expect(await list(host, new AbortController().signal)).toEqual([
      { name: 'down', url: 'http://127.0.0.1:1', current: false },
      {
        name: 'here',
        url: 'http://127.0.0.1:4747',
        current: true,
        busy: 1,
        idle: 0,
        questions: 3,
        brokenExtensions: 0,
      },
      {
        name: 'other',
        url,
        current: false,
        busy: 2,
        idle: 4,
        questions: 1,
        failed: 1,
        failingProviders: ['b'],
        behind: 3,
        brokenExtensions: 1,
      },
    ])
    // Failures count only from the last hour.
    const since = (asked[0] as { args: { since: number } }).args.since
    expect(Date.now() - since).toBeGreaterThanOrEqual(60 * 60_000)
    expect(Date.now() - since).toBeLessThan(2 * 60 * 60_000)
    expect(invoked).toEqual([['status', 'status', { since: expect.any(Number) }]])
  } finally {
    other.close()
  }
})

it('names the Tailscale port of each project the registry knows, for pages opened over the tailnet', async () => {
  const userHome = await temp('ultimate-projects-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/tailscale.json'),
    JSON.stringify({ ports: { '/work/here': { port: 4752 }, '/work/other': { port: 'x' } } }),
  )
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [
      { name: 'here', root: '/work/here', current: true },
      {
        name: 'other',
        root: '/work/other',
        current: false,
        running: { pid: 2, url: 'http://127.0.0.1:1' },
      },
      {
        name: 'unpublished',
        root: '/work/unpublished',
        current: false,
        running: { pid: 3, url: 'http://127.0.0.1:2' },
      },
    ],
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async () => ({ busy: 0, questions: { count: 0 } }),
  })
  const projects = await list(host, new AbortController().signal)
  // Only a numeric port counts; a project the registry does not hold, or holds without one, has none.
  expect(projects.map(({ name, tailnetPort }) => [name, tailnetPort])).toEqual([
    ['here', 4752],
    ['other', undefined],
    ['unpublished', undefined],
  ])
})

it('adds each machine in remotes with its own running projects, and lists one that does not answer as offline', async () => {
  const asked: unknown[] = []
  const laptop = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk))
    request.on('end', () => {
      asked.push([request.url, JSON.parse(body)])
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify({
          result: [
            {
              name: 'my-app',
              url: 'http://127.0.0.1:4747',
              current: true,
              tailnetPort: 4747,
              busy: 1,
              questions: 0,
              idle: 2,
              failingProviders: ['b', 3],
              behind: 'x',
              failed: -1,
            },
            { name: 'scratch', url: 'http://127.0.0.1:4748', current: false },
            { name: 'looped', url: 'https://x', current: false, tailnetPort: 1, machine: 'other' },
            { name: 'unnamed', url: 'https://y', current: false, tailnetPort: 2, machine: '' },
            { name: 'badport', url: 'http://127.0.0.1:1', current: false, tailnetPort: 65_536 },
          ],
        }),
      )
    })
  })
  await new Promise<void>((done) => laptop.listen(0, '127.0.0.1', done))
  const port = (laptop.address() as AddressInfo).port
  const stalled = createServer(() => {})
  await new Promise<void>((done) => stalled.listen(0, '127.0.0.1', done))
  const stalledPort = (stalled.address() as AddressInfo).port
  const userHome = await temp('ultimate-projects-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({
      remotes: {
        [machineHostname()]: { here: 'http://127.0.0.1:9' },
        broken: { bad: 'laptop' },
        laptop: {
          stalled: `http://127.0.0.1:${stalledPort}`,
          'my-app': `http://127.0.0.1:${port}/`,
        },
        tower: { game: 'http://127.0.0.1:9/' },
      },
    }),
  )
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [{ name: 'here', current: true }],
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async () => ({ busy: 0, questions: { count: 0 } }),
  })
  try {
    const signal = new AbortController().signal
    // A machine answers through any of its entries, even with a stalled one listed first; only its own projects
    // published on its tailnet are listed, over HTTPS on the host it was reached on. Rows it got from other machines,
    // this machine's own remotes entry and an address that is no URL are left out.
    expect(await list(host, signal)).toEqual([
      { name: 'here', url: 'http://127.0.0.1:4747', current: true, busy: 0, questions: 0 },
      {
        name: 'my-app',
        url: 'https://127.0.0.1:4747',
        current: false,
        machine: 'laptop',
        busy: 1,
        questions: 0,
        idle: 2,
      },
      { name: 'game', url: 'http://127.0.0.1:9', current: false, machine: 'tower', offline: true },
    ])
    expect(asked).toEqual([['/api/extensions/projects/actions/list', { args: { local: true } }]])
    expect(await list(host, signal, true)).toEqual([
      { name: 'here', url: 'http://127.0.0.1:4747', current: true, busy: 0, questions: 0 },
    ])
  } finally {
    laptop.close()
    stalled.closeAllConnections()
    stalled.close()
  }
})

it('lists the remotes entries of a machine without the projects list, with each entry’s own status', async () => {
  const older = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json')
    const listing = request.url?.endsWith('/projects/actions/list')
    response.statusCode = listing ? 404 : 200
    response.end(
      JSON.stringify(
        listing
          ? { error: 'Unknown extension action' }
          : { result: { busy: 1, questions: { count: 2 } } },
      ),
    )
  })
  await new Promise<void>((done) => older.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(older.address() as AddressInfo).port}`
  const userHome = await temp('ultimate-projects-')
  await mkdir(join(userHome, '.ultimate'))
  await writeFile(
    join(userHome, '.ultimate/settings.json'),
    JSON.stringify({ remotes: { 'old-box': { bot: `${url}/` } } }),
  )
  const host = createTestExtensionHost({
    userHome,
    projects: async () => [],
    system: () => ({ process: { url: 'http://127.0.0.1:4747' } }),
    invoke: async () => ({ busy: 0, questions: { count: 0 } }),
  })
  try {
    expect(await list(host, new AbortController().signal)).toEqual([
      { name: 'bot', url, current: false, machine: 'old-box', busy: 1, questions: 2 },
    ])
  } finally {
    older.close()
  }
})
