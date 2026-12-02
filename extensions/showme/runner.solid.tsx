import { MousePointer2 } from '@lucide/solid'
import { elementOf } from '@ui-sdk/core/observe'
import { onSettled, Show } from 'solid-js'
import { api, errorMessage, pageAgent, ROOT, useAction } from '@/sdk/solid'
import { pace } from '../../lib/timers.shared.ts'
import type { FromFrame, ToFrame } from './protocol.web.ts'
import { isShowMe } from './protocol.web.ts'
import { ParentOriginsAction } from './refs.ts'
import type { ShowMeStep } from './refs.ts'
import { resolveTarget } from './resolve.web.ts'
import type { Target } from './resolve.web.ts'

const GLIDE_MIN_MS = 300
const GLIDE_MAX_MS = 700
const GLIDE_MS_PER_PX = 0.6
const ARRIVE_PX = 40
const DWELL_MS = 350
const SPOT_PAD_PX = 28
const SPOT_MAX_PX = 200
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

  const ring = cursor.querySelector<HTMLElement>('[data-showme-ring]')
  let at: { x: number; y: number } | undefined

  async function glide(element: Element, signal: AbortSignal) {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const box = element.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const to = `translate(${x}px, ${y}px)`
    const from = at ?? { x: x + ARRIVE_PX, y: y + ARRIVE_PX }
    const distance = Math.hypot(x - from.x, y - from.y)
    at = { x, y }
    const reach = Math.max(box.width, box.height) / 2 + SPOT_PAD_PX
    cursor.style.setProperty('--showme-reach', `${Math.min(SPOT_MAX_PX, reach)}px`)
    ring?.style.setProperty('width', `${box.width + 8}px`)
    ring?.style.setProperty('height', `${box.height + 8}px`)
    delete cursor.dataset.landed
    cursor.style.transform = to
    cursor.dataset.shown = ''
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    await cursor.animate(
      [{ transform: `translate(${from.x}px, ${from.y}px)` }, { transform: to }],
      {
        duration: still ? 0 : Math.min(GLIDE_MAX_MS, GLIDE_MIN_MS + distance * GLIDE_MS_PER_PX),
        easing: 'cubic-bezier(0.33, 0, 0.2, 1)',
      },
    ).finished
    signal.throwIfAborted()
    cursor.dataset.landed = ''
    if (!still) await pace(DWELL_MS, signal)
  }

  function hide() {
    at = undefined
    delete cursor.dataset.shown
    delete cursor.dataset.landed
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
        hide()
        active = { replay, origin: event.origin, abort: new AbortController() }
      }
      if (!active.abort.signal.aborted) reply({ showme: 'ready', replay })
      return
    }
    if (active?.replay !== replay || active.origin !== event.origin) return
    if (message.showme === 'cancel') {
      active.abort.abort()
      hide()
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
          reply({
            showme: 'done',
            replay,
            id,
            ok: false,
            broken: errorMessage(error),
          })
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
      class="group/cursor pointer-events-none fixed top-0 left-0 z-[1000] opacity-0 transition-opacity duration-300 data-shown:opacity-100"
      data-showme-cursor
      ref={cursor}
    >
      <div
        class="absolute top-0 left-0 size-[400vmax] -translate-1/2"
        data-showme-spotlight
        style={{
          background:
            'radial-gradient(circle, transparent var(--showme-reach, 64px), rgb(0 0 0 / 0.42) calc(var(--showme-reach, 64px) + 48px))',
        }}
      />
      <div
        class="absolute top-0 left-0 -translate-1/2 rounded-md ring-2 ring-brand opacity-0 transition-opacity duration-300 group-data-landed/cursor:opacity-100"
        data-showme-ring
      />
      <MousePointer2 class="relative size-6 -translate-1 fill-foreground stroke-background stroke-[1.5] drop-shadow-[0_1px_3px_rgb(0_0_0/0.45)]" />
    </div>
  )
}

function PreviewRunner() {
  const origins = useAction(ParentOriginsAction, null, {
    conversation: ROOT,
  }).data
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
