import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeFile } from 'node:fs/promises'
import { temp, sourceCopy, until, post } from '../helpers.ts'
import { copies, launch } from './supervisor-helpers.ts'

it('logs each remote URL when it is registered and when it is no longer served', async () => {
  const home = await temp('ultimate-access-log-')
  const root = await sourceCopy(home)
  copies.set(home, root)
  await writeFile(
    join(home, '.ultimate/settings.json'),
    JSON.stringify({ extensions: { enable: ['tailscale'] } }),
  )
  // Real access registration, without touching the machine's Tailscale Serve mappings.
  await writeFile(
    join(root, 'extensions/tailscale/server.ts'),
    `import { defineExtension } from '@earendil-works/pi-durable'
let remove: (() => void) | undefined
export default function fixture(host: import('../../server/extensions.ts').ExtensionHost) {
  host.onOpen(async () => {
    remove = host.access.allow({ origin: 'https://rog.example.ts.net:5799', verify: () => ({ login: 'owner' }) })
  })
  return defineExtension({ name: 'tailscale' })
}
export const actions = { revoke: async () => { remove?.(); return true } }
`,
  )
  const running = await launch(home)
  // Registration happens while the extensions open, so the remote line may come before the local one.
  await until(
    () =>
      running.output().includes('Ultimate: https://rog.example.ts.net:5799 (remote)') &&
      running.output().includes('Ultimate: http://'),
  )
  const url = /Ultimate: (http:\/\/[^\s]+)/.exec(running.output())![1]
  expect((await post(url, '/api/extensions/tailscale/actions/revoke', { args: null })).status).toBe(
    200,
  )
  await until(() =>
    running
      .output()
      .includes('Ultimate: https://rog.example.ts.net:5799 (remote) is no longer served'),
  )
}, 60000)
