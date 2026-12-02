import { MousePointer2 } from '@lucide/solid'
import { elementOf } from '@ui-sdk/core/observe'
import { onSettled, Show } from 'solid-js'
import { api, errorMessage, pageAgent, ROOT, useAction } from '@/sdk/solid'
import type { FromFrame, ToFrame } from './protocol.web.ts'
import { isShowMe } from './protocol.web.ts'
import { ParentOriginsAction } from './refs.ts'
import type { ShowMeStep } from './refs.ts'
import { resolveTarget } from './resolve.web.ts'
import type { Target } from './resolve.web.ts'

const GLIDE_MS = 400
const TARGET_MS = 30_000
const EXPECT_MS = 10_000

type Ui = ReturnType<typeof pageAgent>
type Component = ReturnType<Ui['snapshot']>[number]

async function candidates(ui: Ui, target: Target) {
  const seen = new Map<string, Component>()
  const add = (found: Awaited<ReturnType<Ui['query']>>) => {
    if (Array.isArray(found)) for (const item of found) seen.set(item.ref, item)
  }
  for (const item of ui.snapshot()) seen.set(item.ref, item)
  add(await ui.query({ text: target.label }))
  if (target.kind) add(await ui.query({ kind: target.kind }))
  return [...seen.values()]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function createRunner(parent: Window, origins: readonly string[], cursor: HTMLElement) {
  const ui = pageAgent()
  let active: { replay: string; origin: string; abort: AbortController } | undefined

  async function glide(element: Element, signal: AbortSignal) {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const box = element.getBoundingClientRect()
    const to = `translate(${box.left + box.width / 2}px, ${box.top + box.height / 2}px)`
    const from = cursor.style.transform || `translate(${innerWidth / 2}px, ${innerHeight / 2}px)`
    cursor.style.transform = to
    cursor.dataset.shown = ''
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    await cursor.animate([{ transform: from }, { transform: to }], {
      duration: still ? 0 : GLIDE_MS,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
    }).finished
    signal.throwIfAborted()
    const ripple = document.createElement('span')
    ripple.className = 'absolute -top-3 -left-3 size-6 rounded-full border-2 border-brand'
    cursor.prepend(ripple)
    void ripple
      .animate(
        [
          { transform: 'scale(0.4)', opacity: 1 },
          { transform: 'scale(1.6)', opacity: 0 },
        ],
        { duration: still ? 0 : 450, easing: 'ease-out' },
      )
      .finished.then(() => ripple.remove())
  }

  async function run(step: ShowMeStep, signal: AbortSignal): Promise<string | undefined> {
    const act = step.do
    if (act && 'send' in act) {
      const composer = await ui.until(
        () => document.querySelector('[data-ui="composer"] textarea') ?? undefined,
        TARGET_MS,
        () => 'no prompt box on the page to send to',
        signal,
      )
      await glide(composer, signal)
      signal.throwIfAborted()
      await api.submit(act.send)
    } else if (act) {
      let broken = ''
      const target = await ui.until(
        async () => {
          const found = resolveTarget(await candidates(ui, act), act)
          if ('ref' in found) return found
          broken = found.broken
          return undefined
        },
        TARGET_MS,
        () => broken || `no control named ${act.label}`,
        signal,
      )
      await glide(elementOf(target.ref), signal)
      signal.throwIfAborted()
      const result = await ui.act(
        {
          steps: [{ ref: target.ref, action: act.action, args: act.args ?? [] }],
        },
        { signal },
      )
      if (!result.ok) return result.error?.message ?? `${act.label} refused ${act.action}`
    }
    const expect = step.expect
    if (expect)
      await ui.until(
        async () => {
          const listed = await candidates(ui, expect)
          const found = resolveTarget(listed, expect)
          const component = 'ref' in found && listed.find((item) => item.ref === found.ref)
          if (
            component &&
            Object.entries(expect.is ?? {}).every(([key, value]) => same(component[key], value))
          )
            return component
          return undefined
        },
        EXPECT_MS,
        () => `${expect.label} never showed${expect.is ? ` as ${JSON.stringify(expect.is)}` : ''}`,
        signal,
      )
    return undefined
  }

  function listen(event: MessageEvent) {
    if (event.source !== parent || !origins.includes(event.origin) || !isShowMe(event.data)) return
    const reply = (message: FromFrame) => parent.postMessage(message, event.origin)
    const message = event.data as ToFrame
    const { replay } = message
    if (message.showme === 'hello') {
      if (active?.replay !== replay) {
        active?.abort.abort()
        active = { replay, origin: event.origin, abort: new AbortController() }
      }
      if (!active.abort.signal.aborted) reply({ showme: 'ready', replay })
      return
    }
    if (active?.replay !== replay || active.origin !== event.origin) return
    if (message.showme === 'cancel') {
      active.abort.abort()
      return
    }
    const { signal } = active.abort
    if (message.showme !== 'step' || signal.aborted) return
    const { id, step } = message
    void run(step, signal).then(
      (broken) => {
        if (signal.aborted) return
        reply(
          broken
            ? { showme: 'done', replay, id, ok: false, broken }
            : { showme: 'done', replay, id, ok: true },
        )
      },
      (error: unknown) => {
        if (!signal.aborted)
          reply({ showme: 'done', replay, id, ok: false, broken: errorMessage(error) })
      },
    )
  }

  const gone = () => {
    if (!active || active.abort.signal.aborted) return
    active.abort.abort()
    parent.postMessage({ showme: 'gone', replay: active.replay } satisfies FromFrame, active.origin)
  }
  addEventListener('message', listen)
  addEventListener('pagehide', gone)
  return () => {
    removeEventListener('message', listen)
    removeEventListener('pagehide', gone)
    gone()
  }
}

function Cursor(props: { origins: readonly string[] }) {
  let cursor!: HTMLDivElement
  onSettled(() => createRunner(window.parent, props.origins, cursor))
  return (
    <div
      aria-hidden="true"
      class="pointer-events-none fixed top-0 left-0 z-[1000] opacity-0 transition-opacity data-shown:opacity-100"
      data-showme-cursor
      ref={cursor}
    >
      <MousePointer2 class="size-5 fill-foreground stroke-background stroke-[1.5] drop-shadow-[0_1px_2px_rgb(0_0_0/0.35)]" />
    </div>
  )
}

function PreviewRunner() {
  const origins = useAction(ParentOriginsAction, null, { conversation: ROOT }).data
  return (
    <Show when={origins()?.length ? origins() : undefined}>
      {(allowed) => <Cursor origins={allowed()} />}
    </Show>
  )
}

export function ShowMeRunner() {
  return (
    <Show when={window.parent !== window}>
      <PreviewRunner />
    </Show>
  )
}
