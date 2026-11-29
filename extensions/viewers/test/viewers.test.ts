import { expect, it } from 'vitest'
import viewers, { viewerOf } from '../server.ts'
import { createViewers, viewerKey } from '../../../server/viewers.ts'
import type { ViewerOf } from '../../../server/viewers.ts'
import { apis, createTestExtensionHost } from '../../../test/helpers.ts'
import { TailscaleApi } from '../../tailscale/api.ts'

it('gives every login but the owner its own view, and this machine’s browser the shared one', () => {
  const owner = 'owner@example.com'
  expect(viewerOf({ device: 'desktop chrome' }, owner)).toBeUndefined()
  expect(viewerOf({ device: 'phone safari', login: owner }, owner)).toBeUndefined()
  expect(viewerOf({ device: 'phone chrome', login: 'guest@example.com' }, owner)).toBe(
    'guest@example.com',
  )
})

it('keeps distinct logins apart, hashing only those that do not fit a key', () => {
  expect(viewerKey('alex+lab@example.com')).toBe('alex+lab@example.com')
  expect(viewerKey('alex_lab@example.com')).toBe('alex_lab@example.com')
  const long = `${'a'.repeat(80)}@example.com`
  expect(viewerKey(long)).toMatch(/^h-[\w-]{22}$/)
  expect(viewerKey(long)).not.toBe(viewerKey(`${'a'.repeat(80)}@example.org`))
  expect(viewerKey('a b@example.com')).not.toBe(viewerKey('a_b@example.com'))
  expect(viewerKey(viewerKey('a b@example.com'))).not.toBe(viewerKey('a b@example.com'))
})

it('reports a throwing resolver and shows that page the shared view', () => {
  const failures: unknown[] = []
  const core = createViewers(
    () => {},
    (error) => failures.push(error),
  )
  core.identify(() => {
    throw new Error('broken')
  })
  expect(core.of({ device: 'phone', login: 'guest@example.com' })).toBeUndefined()
  expect(failures).toHaveLength(1)
})

it('names viewers by the owner tailscale reads, and stops naming them when it unloads', () => {
  let changes = 0
  const core = createViewers(
    () => changes++,
    (error) => {
      throw error
    },
  )
  const provided = apis()
  provided.implement(TailscaleApi, {
    status: () => ({ state: 'ready', allow: [], owner: 'owner@example.com' }),
  })
  let stop = () => {}
  viewers(
    createTestExtensionHost({
      want: provided.want,
      viewers: { identify: (resolve: ViewerOf) => (stop = core.identify(resolve)) },
    }),
  )
  expect(changes).toBe(1)
  expect(core.of({ device: 'phone', login: 'owner@example.com' })).toBeUndefined()
  expect(core.of({ device: 'phone', login: 'guest@example.com' })).toBe('guest@example.com')
  stop()
  expect(changes).toBe(2)
  expect(core.of({ device: 'phone', login: 'guest@example.com' })).toBeUndefined()
})
