import { MousePointer2 } from '@lucide/solid'
import { elementOf } from '@ui-sdk/core/observe'
import { onSettled, Show } from 'solid-js'
import { api, errorMessage, pageAgent, ROOT, useAction } from '@/sdk/solid'
import { deadline } from '../../lib/timers.shared.ts'
import type { FromFrame, ToFrame } from './protocol.web.ts'
import { isShowMe } from './protocol.web.ts'
import { ParentOriginsAction } from './refs.ts'
import type { ShowMeStep } from './refs.ts'
import { resolveTarget } from './resolve.web.ts'
import type { Target } from './resolve.web.ts'

const GLIDE_MS = 400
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

function waitForExpect(ui: Ui, expect: NonNullable<ShowMeStep['expect']>) {
  return new Promise<string | undefined>((resolve) => {
    let checking = false
    let again = false
    const finish = (broken: string | undefined) => {
      observer.disconnect()
      cancel()
      resolve(broken)
    }
    const check = async () => {
      if (checking) return void (again = true)
      checking = true
      do {
        again = false
        const listed = await candidates(ui, expect)
        const found = resolveTarget(listed, expect)
        const component = 'ref' in found && listed.find((item) => item.ref === found.ref)
        if (
          component &&
          Object.entries(expect.is ?? {}).every(([key, value]) => same(component[key], value))
        )
          return finish(undefined)
      } while (again)
      checking = false
    }
    const observer = new MutationObserver(() => void check())
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
    const cancel = deadline(EXPECT_MS, () =>
      finish(`${expect.label} never showed${expect.is ? ` as ${JSON.stringify(expect.is)}` : ''}`),
    )
    void check()
  })
}

export function createRunner(parent: Window, origins: readonly string[], cursor: HTMLElement) {
  const ui = pageAgent()

  async function glide(element: Element) {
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

  async function run(step: ShowMeStep): Promise<string | undefined> {
    const act = step.do
    if (act && 'send' in act) {
      const composer = document.querySelector('[data-ui="composer"] textarea')
      if (!composer) return 'no prompt box on the page to send to'
      await glide(composer)
      await api.submit(act.send)
    } else if (act) {
      const found = resolveTarget(await candidates(ui, act), act)
      if ('broken' in found) return found.broken
      await glide(elementOf(found.ref))
      const result = await ui.act({
        steps: [{ ref: found.ref, action: act.action, args: act.args ?? [] }],
      })
      if (!result.ok) return result.error?.message ?? `${act.label} refused ${act.action}`
    }
    return step.expect ? waitForExpect(ui, step.expect) : undefined
  }

  function listen(event: MessageEvent) {
    if (event.source !== parent || !origins.includes(event.origin) || !isShowMe(event.data)) return
    const reply = (message: FromFrame) => parent.postMessage(message, event.origin)
    const message = event.data as ToFrame
    if (message.showme === 'hello') return reply({ showme: 'ready' })
    if (message.showme !== 'step') return
    const { id, step } = message
    run(step).then(
      (broken) =>
        reply(
          broken ? { showme: 'done', id, ok: false, broken } : { showme: 'done', id, ok: true },
        ),
      (error: unknown) => reply({ showme: 'done', id, ok: false, broken: errorMessage(error) }),
    )
  }

  addEventListener('message', listen)
  const framer = framerOrigin()
  if (framer && origins.includes(framer))
    parent.postMessage({ showme: 'ready' } satisfies FromFrame, framer)
  return () => removeEventListener('message', listen)
}

const framerOrigin = () =>
  location.ancestorOrigins?.[0] ?? (document.referrer && URL.parse(document.referrer)?.origin)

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
