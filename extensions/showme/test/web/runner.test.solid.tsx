import { settle } from '@ui-sdk/core/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { createSignal } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog.solid.tsx'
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
import type { FromFrame, ToFrame } from '../../protocol.web.ts'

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

const origin = 'http://127.0.0.1:4747'
const replay = 'run-1'

function framedRunner(cursor: HTMLElement) {
  const frame = document.body.appendChild(document.createElement('iframe'))
  const parent = frame.contentWindow!
  const replies: FromFrame[] = []
  const answered = Promise.withResolvers<FromFrame>()
  parent.postMessage = (message: FromFrame) => {
    replies.push(message)
    if (message.showme === 'done') answered.resolve(message)
  }
  const stop = createRunner(parent, [origin], cursor)
  const send = (data: ToFrame, from = origin, source = parent) =>
    dispatchEvent(new MessageEvent('message', { data, origin: from, source }))
  send({ showme: 'hello', replay })
  return {
    send,
    replies,
    answered: answered.promise,
    stop: () => {
      stop()
      frame.remove()
    },
  }
}

it('only acts for the preview’s parent on an allowed origin, moving the cursor and reporting done', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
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
  const { send, replies, answered, stop } = framedRunner(cursor)
  const step: ToFrame = {
    showme: 'step',
    replay,
    id: 3,
    step: {
      say: 'Open the previews.',
      do: { label: 'Open 2 previews', kind: 'button', action: 'press' },
    },
  }
  send(step, 'http://127.0.0.1:4899')
  send(step, origin, window)
  send(step)
  expect(await answered).toEqual({ showme: 'done', replay, id: 3, ok: true })
  expect(replies).toEqual([
    { showme: 'ready', replay },
    { showme: 'done', replay, id: 3, ok: true },
  ])
  expect(cursor.style.transform).toBe('translate(160px, 52px)')
  expect(cursor.dataset.shown).toBe('')
  expect(cursor.dataset.landed).toBe('')
  expect(pressed).toBe(1)
  stop()
})

it('reports a step broken when its control is gone', async () => {
  vi.useFakeTimers()
  const container = renderSolid(() => <div data-cursor />)
  const { send, answered, stop } = framedRunner(
    container.querySelector<HTMLElement>('[data-cursor]')!,
  )
  send({
    showme: 'step',
    replay,
    id: 0,
    step: { say: 'Publish.', do: { label: 'Publish', action: 'press' } },
  })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(await answered).toEqual({
    showme: 'done',
    replay,
    id: 0,
    ok: false,
    broken: 'Timed out after 30s: no control named Publish',
  })
  stop()
})

it('does not press a control when Stop arrives during the cursor glide', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const started = Promise.withResolvers<void>()
  const glide = Promise.withResolvers<void>()
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => {
      started.resolve()
      return { finished: glide.promise }
    },
  })
  const pressed = vi.fn<() => void>()
  const container = renderSolid(() => (
    <>
      <Button onClick={pressed}>Apply</Button>
      <div data-cursor />
    </>
  ))
  const { send, replies, stop } = framedRunner(
    container.querySelector<HTMLElement>('[data-cursor]')!,
  )
  send({
    showme: 'step',
    replay,
    id: 0,
    step: { say: 'Apply the change.', do: { label: 'Apply', action: 'press' } },
  })
  await started.promise
  send({ showme: 'cancel', replay })
  glide.resolve()
  await settle()
  expect(pressed).not.toHaveBeenCalled()
  expect(replies).toEqual([{ showme: 'ready', replay }])
  stop()
})

function blockedPage(dismissible: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({ finished: Promise.resolve() }),
  })
  const pressed = vi.fn<() => void>()
  const [open, setOpen] = createSignal(true)
  const container = renderSolid(() => (
    <>
      <Button onClick={pressed}>Apply</Button>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent data-showme-dismiss={dismissible ? '' : undefined}>
          <DialogTitle>Get ready</DialogTitle>
        </DialogContent>
      </Dialog>
      <div data-cursor />
    </>
  ))
  const runner = framedRunner(container.querySelector<HTMLElement>('[data-cursor]')!)
  runner.send({
    showme: 'step',
    replay,
    id: 0,
    step: { say: 'Apply the change.', do: { label: 'Apply', action: 'press' } },
  })
  return { ...runner, pressed, open }
}

it('closes a popup marked safe to dismiss, says so, then runs the step', async () => {
  const { answered, replies, pressed, open, stop } = blockedPage(true)
  expect(await answered).toEqual({ showme: 'done', replay, id: 0, ok: true })
  expect(replies).toContainEqual({ showme: 'clearing', replay, id: 0, label: 'Get ready' })
  expect(open()).toBe(false)
  expect(pressed).toHaveBeenCalledOnce()
  stop()
})

it('leaves an unmarked popup open and breaks the step with its label', async () => {
  const { answered, replies, pressed, open, stop } = blockedPage(false)
  expect(await answered).toEqual({
    showme: 'done',
    replay,
    id: 0,
    ok: false,
    broken: 'Get ready is blocking the page',
  })
  expect(replies.some((reply) => reply.showme === 'clearing')).toBe(false)
  expect(open()).toBe(true)
  expect(pressed).not.toHaveBeenCalled()
  stop()
})

it('keeps open a marked popup the previous step opened, and acts inside it', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: () => ({ finished: Promise.resolve() }),
  })
  const searched = vi.fn<() => void>()
  const [open, setOpen] = createSignal(false)
  const container = renderSolid(() => (
    <>
      <Button onClick={() => setOpen(true)}>Open commands</Button>
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent data-showme-dismiss="">
          <DialogTitle>Command Palette</DialogTitle>
          <Button onClick={searched}>Show recent activity</Button>
        </DialogContent>
      </Dialog>
      <div data-cursor />
    </>
  ))
  const frame = document.body.appendChild(document.createElement('iframe'))
  const parent = frame.contentWindow!
  const done: FromFrame[] = []
  const answered = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  parent.postMessage = (message: FromFrame) => {
    if (message.showme !== 'done') return
    done.push(message)
    answered[message.id].resolve()
  }
  const stop = createRunner(
    parent,
    [origin],
    container.querySelector<HTMLElement>('[data-cursor]')!,
  )
  const send = (data: ToFrame) =>
    dispatchEvent(new MessageEvent('message', { data, origin, source: parent }))
  send({ showme: 'hello', replay })
  send({
    showme: 'step',
    replay,
    id: 0,
    step: { say: 'Open the palette.', do: { label: 'Open commands', action: 'press' } },
  })
  await answered[0].promise
  await settle()
  expect(document.querySelector('[data-showme-dismiss][data-open]')).not.toBeNull()
  send({
    showme: 'step',
    replay,
    id: 1,
    step: { say: 'Pick activity.', do: { label: 'Show recent activity', action: 'press' } },
  })
  await answered[1].promise
  expect(done).toEqual([
    { showme: 'done', replay, id: 0, ok: true },
    { showme: 'done', replay, id: 1, ok: true },
  ])
  expect(searched).toHaveBeenCalledOnce()
  stop()
  frame.remove()
})
