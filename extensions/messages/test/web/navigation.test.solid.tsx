import { flush } from 'solid-js'
import { beforeEach, expect, it, vi } from 'vitest'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { MessageNavigation } from '../../navigation.solid.tsx'

const { emit } = vi.hoisted(() => ({ emit: vi.fn<(event: string, data: unknown) => void>() }))
vi.mock('@/sdk/solid', async () => ({
  ...(await vi.importActual('../../../../web/src/sdk/solid.ts')),
  events: { emit },
  useConversation: () => () => ({ id: 812, entries: [], loading: false }),
  useDocOf: () => () => undefined,
  useEvent: () => {},
  useReady: () => () => ({ ready: true }),
  useStore: () => () => 'agent',
}))

beforeEach(() => {
  emit.mockClear()
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => (run(), 0))
})

const openedAt = (entry: string) => {
  history.replaceState(null, '', `/?conversation=812&entry=${entry}`)
  renderSolid(() => <MessageNavigation />)
  flush()
  expect(location.search).toBe('?conversation=812')
  return emit.mock.calls
}

it('reveals the message a link names', () => {
  expect(openedAt('9031')).toEqual([
    ['ultimate:reveal-entry', expect.objectContaining({ conversationId: 812, entryId: 9031 })],
  ])
})

it.each(['', '0', '-1', 'x'])('looks for no message when the address says "%s"', (entry) => {
  expect(openedAt(entry)).toEqual([])
})
