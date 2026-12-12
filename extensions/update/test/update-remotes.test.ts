import { afterEach, expect, it, vi } from 'vitest'
import { writeJson } from '../../../lib/json-file.ts'
import { machineHostname } from '../../../lib/machine.ts'
import { userSettingsPath } from '../../../lib/settings.ts'
import type { ActionContext } from '../../../server/actions.ts'
import { removeTemp, temp } from '../../../test/helpers.ts'
import { actions } from '../server.ts'

const homes: string[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  for (const home of homes.splice(0)) await removeTemp(home)
})

async function remoteContext() {
  vi.stubEnv('ULTIMATE_CLOUD_URL', undefined)
  vi.stubEnv('ULTIMATE_INSTANCE_OWNER', undefined)
  const userHome = await temp('ultimate-update-remotes-')
  homes.push(userHome)
  await writeJson(userSettingsPath(userHome), {
    remotes: {
      [machineHostname()]: { app: 'https://here.example.test' },
      peer: { preferred: 'https://peer.example.test', alternate: 'https://alt.example.test' },
      offline: { app: 'https://offline.example.test' },
    },
  })
  return { host: { userHome }, signal: new AbortController().signal } as ActionContext
}

const actionUrl = (origin: string, action: string) =>
  `${origin}/api/extensions/update/actions/${action}`

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

it('reads one state per configured remote machine, including migrations and offline status', async () => {
  const ctx = await remoteContext()
  const fetch = vi.fn<Fetch>(async (url, init) => {
    expect(init).toMatchObject({ method: 'POST', body: '{"args":null}' })
    if (url === actionUrl('https://peer.example.test', 'state'))
      return Response.json({
        result: {
          root: '/peer/ultimate',
          behind: 3,
          version: '2026.12.0',
          migrations: ['migrations/next.md'],
        },
      })
    throw new TypeError('Connection refused')
  })
  vi.stubGlobal('fetch', fetch)
  expect(await actions.remotes(null, ctx)).toMatchObject([
    {
      machine: 'peer',
      url: 'https://peer.example.test',
      root: '/peer/ultimate',
      behind: 3,
      version: '2026.12.0',
      migrations: ['migrations/next.md'],
    },
    { machine: 'offline', url: 'https://offline.example.test', offline: true },
  ])
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    actionUrl('https://peer.example.test', 'state'),
    actionUrl('https://alt.example.test', 'state'),
    actionUrl('https://offline.example.test', 'state'),
  ])
})

it('only updates configured machines and returns a migration refusal without trying another entry', async () => {
  const ctx = await remoteContext()
  const refusal = { ok: false, refused: 'This update includes a migration' }
  const fetch = vi.fn<Fetch>(async () => Response.json({ result: refusal }))
  vi.stubGlobal('fetch', fetch)
  expect(
    await actions['update-remote']({ machine: 'https://unconfigured.example.test' }, ctx),
  ).toMatchObject({ ok: false, refused: expect.stringContaining('Unknown remote machine') })
  expect(fetch).not.toHaveBeenCalled()
  expect(await actions['update-remote']({ machine: 'peer', allowMigration: true }, ctx)).toEqual(
    refusal,
  )
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    actionUrl('https://peer.example.test', 'update'),
    expect.objectContaining({ method: 'POST', body: '{"args":null}' }),
  )
})
