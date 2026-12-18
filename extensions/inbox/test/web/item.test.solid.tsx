import { settle } from '@ui-sdk/core/testing'
import { createAgent } from '@ui-sdk/solid/agent'
import { flush } from 'solid-js'
import { expect, it, vi } from 'vitest'
import { SOURCE_HEADER } from '../../../../shared/protocol.ts'
import type { FakeSource } from '../../../../test/web/fake-source.ts'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'
import { ItemActions } from '../../item.solid.tsx'
import type { Item } from '../../refs.ts'

const harness = vi.hoisted(() => ({
  sources: [] as FakeSource[],
  calls: [] as { path: string; args: unknown; source: string | null }[],
  refuse: false,
}))
vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createApi } = await import('../../../../web/src/sdk/api.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createRegistry } = await import('../../../../web/src/sdk/registry.ts')
  const { FakeSource, fakeSubscriptions } = await import('../../../../test/web/fake-source.ts')
  const subscriptions = fakeSubscriptions(harness.sources)
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = input as string
    if (!path.startsWith('/api/extensions/'))
      return subscriptions.handle(path, init) ?? Response.json({ ok: true })
    const source = new Headers(init?.headers).get(SOURCE_HEADER)
    harness.calls.push({ path, args: JSON.parse(init!.body as string).args, source })
    return harness.refuse
      ? Response.json({ error: 'Item #7 is already done' }, { status: 500 })
      : Response.json({ result: null })
  }
  const store = createStore({
    eventSource: (url) => {
      const stream = new FakeSource(url)
      harness.sources.push(stream)
      return stream
    },
    fetch,
  })
  const api = createApi(store, { fetch })
  return { store, api, registry: createRegistry(), uiState: createUiState(api.updateUi) }
})

const agent = createAgent()

const item = (fields: Partial<Item>): Item => ({
  id: 7,
  kind: 'notice',
  text: 'Unknown extension: health',
  owner: 'user',
  at: 0,
  ...fields,
})

it('dismisses as whoever pressed, and keeps the card with the error when the action fails', async () => {
  const container = renderSolid(() => <ItemActions item={item({})} />)
  const press = async () => {
    const button = agent
      .snapshot()
      .find((entry) => !entry.offPage && entry.label === 'Dismiss #7: Unknown extension: health')!
    expect(await agent.act({ steps: [{ ref: button.ref, action: 'press' }] })).toMatchObject({
      ok: true,
    })
    await settle()
    flush()
  }
  await press()
  expect(harness.calls).toEqual([
    { path: '/api/extensions/inbox/actions/done', args: { id: 7 }, source: 'agent' },
  ])
  expect(container.querySelector('[role="alert"]')).toBeNull()

  harness.refuse = true
  container.querySelector<HTMLButtonElement>('button')!.click()
  await settle()
  flush()
  expect(harness.calls.at(-1)).toMatchObject({ args: { id: 7 }, source: 'person' })
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Item #7 is already done',
  )
  expect(container.querySelector('[data-inbox-actions="7"] button')?.textContent).toContain(
    'Dismiss',
  )

  harness.refuse = false
  await press()
  expect(container.querySelector('[role="alert"]')).toBeNull()
})

it('names a to-do’s own action Done and offers @ultimate’s help', () => {
  const container = renderSolid(() => <ItemActions item={item({ kind: 'todo' })} />)
  const labels = [...container.querySelectorAll('button')].map((button) =>
    button.getAttribute('aria-label'),
  )
  expect(labels).toEqual(['Done #7: Unknown extension: health', 'Ask @ultimate to help with #7'])
})
