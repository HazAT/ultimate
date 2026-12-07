import { settle } from '@ui-sdk/core/testing'
import { createSignal, flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { ROOT } from '@/sdk/solid'
import { FakeSource, fakeSubscriptions } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { registry, store } from '../../../../web/src/sdk/client.ts'
import { provide } from '../../../../web/src/sdk/types.ts'
import { MessagesDoc } from '../../../messages/refs.ts'
import type { InboxItem } from '../../points.web.ts'
import { InboxItems } from '../../points.web.ts'
import { AppBadge, Inbox } from '../../surface.solid.tsx'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  server: undefined as ReturnType<typeof fakeSubscriptions> | undefined,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { FakeSource, answerReadsWith } = await import('../../../../test/web/fake-source.ts')
  const fetch = answerReadsWith(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      harness.server?.handle(input as string, init) ?? Response.json({ ok: true }),
  )
  return {
    store: createStore({
      eventSource: (url) => {
        const stream = new FakeSource(url)
        harness.sources.push(stream)
        return stream
      },
      fetch,
    }),
    registry: createRegistry(),
    uiState: createUiState(undefined),
    api: {},
  }
})

harness.server = fakeSubscriptions(harness.sources)

it('shows one Answered section under the empty Inbox headline and keeps the selected item', async ({
  onTestFinished,
}) => {
  const setAppBadge = vi.fn<Navigator['setAppBadge']>(async () => {})
  const clearAppBadge = vi.fn<Navigator['clearAppBadge']>(async () => {})
  Object.assign(navigator, { setAppBadge, clearAppBadge })
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
  store.start()
  onTestFinished(() => {
    store.stop()
    Reflect.deleteProperty(navigator, 'setAppBadge')
    Reflect.deleteProperty(navigator, 'clearAppBadge')
    vi.unstubAllGlobals()
  })
  harness.sources[0].open()
  const item = (key: string, at: number): InboxItem => ({
    key,
    at,
    tag: 'task',
    title: key,
    pane: null,
  })
  const [items, setItems] = createSignal([item('a:1', 2), item('a:2', 1), item('a:3', 3)])
  await registry.setLoaders({
    'extensions/provider/web.solid.tsx': async () => ({
      default: { provides: [provide(InboxItems, () => items)] },
    }),
  })
  const container = renderSolid(() => (
    <>
      <Inbox />
      <AppBadge />
    </>
  ))
  flush()
  await settle()
  expect(setAppBadge).not.toHaveBeenCalled()
  expect(clearAppBadge).not.toHaveBeenCalled()

  const at = Date.now()
  harness.server!.of(ROOT)!.send('doc', {
    kind: MessagesDoc.kind,
    value: {
      next: 5,
      messages: [
        {
          id: 1,
          from: 'remote',
          to: 'user',
          text: 'Native question',
          at,
          reply: true,
          state: 'answered',
        },
        {
          id: 2,
          from: 'user',
          to: 'remote',
          text: 'Native reply',
          at,
          re: 1,
          reply: false,
          state: 'delivered',
        },
        {
          id: 3,
          from: 'remote',
          to: 'user',
          text: 'Provided question',
          at,
          reply: true,
          state: 'answered',
        },
        {
          id: 4,
          from: 'user',
          to: 'remote',
          text: 'Native reply',
          at,
          re: 3,
          reply: false,
          state: 'delivered',
        },
      ],
    },
  })
  flush()
  await settle()
  expect(setAppBadge).toHaveBeenLastCalledWith(3)
  expect(container.textContent).not.toContain('accept picks')
  expect(container.textContent).not.toContain('open branch')
  expect(container.querySelector('[aria-label="Answered"]')).toBeNull()

  container.querySelector<HTMLButtonElement>('[data-inbox-row="a:1"]')!.click()
  flush()
  setItems([
    { ...item('a:1', 2), settled: { at: 9, by: 'Casey' }, pane: <p>Read-only answer</p> },
    { ...item('a:2', 1), settled: { at: 5, by: 'Lee' } },
    {
      ...item('message:3', 3),
      title: 'Provided question',
      settled: { at: 4, by: 'Morgan' },
    },
  ])
  flush()
  await settle()
  expect(clearAppBadge).toHaveBeenCalledOnce()
  expect(container.querySelector('h2')?.textContent).toBe('Nothing waits on you')
  expect(container.textContent).not.toContain('Waiting on you · 0')
  expect(container.textContent).not.toContain('Answered today')
  const sections = container.querySelectorAll('section[aria-label="Answered"]')
  expect(sections).toHaveLength(1)
  const history = sections[0]
  expect(
    [...history.querySelectorAll('[data-inbox-row]')].map((row) =>
      row.getAttribute('data-inbox-row'),
    ),
  ).toEqual(['a:1', 'a:2', 'message:3'])
  expect(history.querySelector('time')?.dateTime).toBe(new Date(9).toISOString())
  expect(history.querySelector('time')?.title).toMatch(/^Answered /)
  expect(history.textContent?.match(/Native question/g)).toHaveLength(1)
  expect(history.textContent?.match(/Provided question/g)).toHaveLength(1)
  expect(container.querySelector('[data-inbox-row="1"]')).toBeNull()
  expect(history.querySelector('[aria-current="true"]')?.textContent).toContain('Answered by Casey')
  const reading = container.querySelector('[data-inbox-item="a:1"]')!
  expect(reading.textContent).toContain('Answered by Casey')
  expect(reading.textContent).toContain('Read-only answer')

  setItems((current) => current.filter((entry) => entry.key !== 'a:1'))
  flush()
  await settle()
  expect(history.querySelector('[aria-current="true"]')?.getAttribute('data-inbox-row')).toBe('a:2')
  expect(container.querySelector('[data-inbox-item="a:2"]')?.textContent).toContain(
    'Answered by Lee',
  )
})
