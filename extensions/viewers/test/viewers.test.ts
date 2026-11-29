import { expect, it } from 'vitest'
import viewers, { viewerOf } from '../server.ts'
import { createViewers } from '../../../server/viewers.ts'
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
  expect(viewerOf({ device: 'phone chrome', login: 'a b+c@example.com' }, owner)).toBe(
    'a_b_c@example.com',
  )
})

it('names viewers by the owner tailscale reads, and stops naming them when it unloads', () => {
  let changes = 0
  const core = createViewers(() => changes++)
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
