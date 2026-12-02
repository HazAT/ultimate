import { afterEach, expect, it, vi } from 'vitest'
import { Button } from '@/components/ui/button.solid.tsx'
import { renderSolid } from '../../../../test/web/solid-dom-setup.ts'

vi.mock('../../../../web/src/sdk/client.ts', async () => {
  const { createStore } = await import('../../../../web/src/sdk/store.ts')
  const { createUiState } = await import('../../../../web/src/sdk/ui-state.ts')
  const { createUiAgent } = await import('../../../../web/src/sdk/agent.ts')
  const { createControlWaiter } = await import('../../../../web/src/sdk/controls.ts')
  const uiAgent = createUiAgent()
  return {
    store: createStore(),
    uiState: createUiState(undefined),
    api: {},
    uiAgent,
    controlWaiter: createControlWaiter(uiAgent.bridge, Promise.resolve(), () => Promise.resolve()),
  }
})

vi.mock('@/sdk/solid', async (original) => ({
  ...(await original<typeof import('@/sdk/solid')>()),
  useAction: () => ({ data: () => [] }),
}))

import { createRunner, ShowMeRunner } from '../../runner.solid.tsx'
import type { FromFrame } from '../../protocol.web.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  Reflect.deleteProperty(Element.prototype, 'animate')
})

it('does not mount a runner when the framed page has no parent allowlist', () => {
  vi.spyOn(window, 'parent', 'get').mockReturnValue({} as Window)
  const container = renderSolid(() => <ShowMeRunner />)
  expect(container.querySelector('[data-showme-cursor]')).toBeNull()
})

it('only acts for the preview’s parent on an allowed origin, moving the cursor and reporting done', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({ finished: Promise.resolve() }),
  })
  let pressed = 0
  const container = renderSolid(() => (
    <>
      <Button onClick={() => void pressed++}>Open 4 previews</Button>
      <div data-cursor />
    </>
  ))
  const target = container.querySelector('button')!
  target.getBoundingClientRect = () => new DOMRect(100, 40, 120, 24)
  const cursor = container.querySelector<HTMLElement>('[data-cursor]')!
  const parent = document.body.appendChild(document.createElement('iframe')).contentWindow!
  const origin = 'http://127.0.0.1:4747'
  const replies: FromFrame[] = []
  const answered = new Promise<FromFrame>((resolve) => {
    parent.postMessage = ((message: FromFrame) => {
      replies.push(message)
      if (message.showme === 'done') resolve(message)
    }) as Window['postMessage']
  })
  const stop = createRunner(parent, [origin], cursor)
  const step = {
    showme: 'step',
    id: 3,
    step: {
      say: 'Open the previews.',
      do: { label: 'Open 2 previews', kind: 'button', action: 'press' },
    },
  }
  dispatchEvent(
    new MessageEvent('message', { data: step, origin: 'http://127.0.0.1:4899', source: parent }),
  )
  dispatchEvent(new MessageEvent('message', { data: step, origin, source: window }))
  dispatchEvent(new MessageEvent('message', { data: step, origin, source: parent }))
  expect(await answered).toEqual({ showme: 'done', id: 3, ok: true })
  stop()
  expect(replies).toEqual([{ showme: 'done', id: 3, ok: true }])
  expect(cursor.style.transform).toBe('translate(160px, 52px)')
  expect(cursor.dataset.shown).toBe('')
  expect(pressed).toBe(1)
})

it('reports a step broken when its control is gone', async () => {
  vi.useFakeTimers()
  const container = renderSolid(() => <div data-cursor />)
  const parent = document.body.appendChild(document.createElement('iframe')).contentWindow!
  const origin = 'http://127.0.0.1:4747'
  const answered = new Promise<FromFrame>((resolve) => {
    parent.postMessage = ((message: FromFrame) => {
      if (message.showme === 'done') resolve(message)
    }) as Window['postMessage']
  })
  const stop = createRunner(
    parent,
    [origin],
    container.querySelector<HTMLElement>('[data-cursor]')!,
  )
  dispatchEvent(
    new MessageEvent('message', {
      data: {
        showme: 'step',
        id: 0,
        step: { say: 'Publish.', do: { label: 'Publish', action: 'press' } },
      },
      origin,
      source: parent,
    }),
  )
  await vi.advanceTimersByTimeAsync(30_000)
  expect(await answered).toEqual({
    showme: 'done',
    id: 0,
    ok: false,
    broken: 'Timed out after 30s: no control named Publish',
  })
  stop()
})
