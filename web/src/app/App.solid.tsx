import {
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from 'solid-js'
import {
  errorMessage,
  ROOT,
  SurfaceActive,
  useConversation,
  useConversations,
  useExtensions,
  useReady,
  useStore,
  useSystem,
  useUiState,
  writingAs,
} from '../sdk/hooks.ts'
import type { JsonValue } from '@earendil-works/chord/json'
import { shellKeys, shownSurface } from '../sdk/actions.ts'
import { store, uiState } from '../sdk/client.ts'
import { Contribution, Slot } from '../sdk/contribution.solid.tsx'
import { HOME, surfaceItems } from '../sdk/registry.ts'
import type { SurfaceItem } from '../sdk/registry.ts'
import { rendered } from '../sdk/resume.ts'
import { ExtensionErrors, StackedFailure } from './error-stack.solid.tsx'
import { Header } from './header.solid.tsx'
import { installShortcuts } from './keyboard.ts'
import { installModifierHint } from './modifier-hint.ts'
import { CommandPalette } from './palette.solid.tsx'
import { projectTitle } from './project.ts'
import { Conversation, StatusLine } from './shell.solid.tsx'
import { TitleBar } from './titlebar.solid.tsx'

function onScreen({ id, title }: { id: string; title: string }) {
  const current = store.getState().ui.surface
  if (current?.id !== id || current.title !== title) store.setUi({ surface: { id, title } })
}

function BareConversationFallback() {
  onSettled(() => onScreen({ id: HOME, title: 'Agent' }))
  return (
    <>
      <Header />
      <Conversation />
      <StatusLine />
    </>
  )
}

function SurfaceFailed(props: { surface: SurfaceItem; error: unknown; onFailed: () => void }) {
  onSettled(() => {
    const { surface, error } = props
    console.error(`[surface ${surface.id}]`, error)
    const instead = surface.id === HOME ? 'a bare conversation shows' : 'Agent shows'
    store.notify({
      level: 'warning',
      message: `The ${surface.title} surface (${surface.extension}) failed, so ${instead}: ${errorMessage(error)}`,
    })
    props.onFailed()
  })
  return null
}

const surfaceKey = (surface: SurfaceItem) => `${surface.extension}:${surface.id}:${surface.version}`

const sameSurfaces = (a: readonly SurfaceItem[], b: readonly SurfaceItem[]) =>
  a.length === b.length &&
  a.every(
    (item, at) =>
      item.extension === b[at].extension &&
      item.id === b[at].id &&
      item.version === b[at].version &&
      item.component === b[at].component,
  )

function Surfaces(props: { surfaces: readonly SurfaceItem[]; available: readonly SurfaceItem[] }) {
  const [failed, setFailed] = createSignal<ReadonlySet<string>>(new Set())
  const markFailed = (key: string) =>
    setFailed((previous) => {
      if (previous.has(key)) return previous
      const next = new Set(previous)
      next.add(key)
      return next
    })
  const active = createMemo(() =>
    props.surfaces.find((surface) => !failed().has(surfaceKey(surface))),
  )
  const mounted = createMemo<readonly SurfaceItem[]>(
    (previous = []) => {
      const byKey = new Map(props.available.map((item) => [surfaceKey(item), item]))
      const failedKeys = failed()
      const kept = previous
        .map((item) => {
          const current = byKey.get(surfaceKey(item))
          return current?.component === item.component ? current : undefined
        })
        .filter(
          (item): item is SurfaceItem => item !== undefined && !failedKeys.has(surfaceKey(item)),
        )
      const current = active()
      if (current && !kept.some((item) => surfaceKey(item) === surfaceKey(current)))
        kept.push(current)
      return kept
    },
    { equals: sameSurfaces },
  )
  const activeKey = createMemo(() => {
    const current = active()
    return current ? surfaceKey(current) : undefined
  })
  createEffect(
    () => {
      const current = active()
      return current ? { id: current.id, title: current.title } : undefined
    },
    (shown) => {
      if (shown) onScreen(shown)
    },
  )
  return (
    <>
      <For each={mounted()} keyed={surfaceKey}>
        {(surface) => (
          <SurfacePane
            active={activeKey() === surfaceKey(surface())}
            onFailed={() => markFailed(surfaceKey(surface()))}
            surface={surface()}
          />
        )}
      </For>
      <Show when={!active()}>
        <BareConversationFallback />
      </Show>
    </>
  )
}

function SurfacePane(props: { surface: SurfaceItem; active: boolean; onFailed: () => void }) {
  const active = createMemo(() => props.active)
  const scrolled = new Map<Element, { top: number; left: number }>()
  const pane = (
    <div
      class="flex min-h-0 min-w-0 flex-1 flex-col [&[hidden]]:hidden"
      data-surface-pane={props.surface.id}
    >
      <SurfaceActive value={active}>
        <Contribution
          fallback={(_, error) => (
            <SurfaceFailed error={error} onFailed={props.onFailed} surface={props.surface} />
          )}
          item={props.surface}
          props={{}}
        />
      </SurfaceActive>
    </div>
  ) as HTMLDivElement
  const recordScroll = (event: Event) => {
    if (pane.hidden) return
    const target = event.target
    if (target instanceof Element) {
      if (target.scrollTop === 0 && target.scrollLeft === 0) scrolled.delete(target)
      else scrolled.set(target, { top: target.scrollTop, left: target.scrollLeft })
    }
  }
  pane.addEventListener('scroll', recordScroll, { capture: true, passive: true })
  onCleanup(() => pane.removeEventListener('scroll', recordScroll, { capture: true }))
  createRenderEffect(active, (shown, previous) => {
    if (shown) {
      pane.hidden = false
      pane.inert = false
      pane.removeAttribute('aria-hidden')
      if (previous === false) {
        for (const [node, pos] of scrolled) {
          if (!node.isConnected) {
            scrolled.delete(node)
            continue
          }
          node.scrollTop = pos.top
          node.scrollLeft = pos.left
        }
      }
      return
    }
    if (pane.contains(document.activeElement) && document.activeElement instanceof HTMLElement)
      document.activeElement.blur()
    for (const [node] of scrolled) {
      if (!node.isConnected) scrolled.delete(node)
      else scrolled.set(node, { top: node.scrollTop, left: node.scrollLeft })
    }
    pane.hidden = true
    pane.inert = true
    pane.setAttribute('aria-hidden', 'true')
  })
  return pane
}

function useDocumentTitle() {
  const conversation = useConversation()
  const conversations = useConversations()
  const system = useSystem()
  const shown = useStore((state) => state.ui.surface)
  createEffect(
    () => {
      const { id, busy } = conversation()
      const label = conversations().find((row) => row.id === id)?.label
      const surface = shown()
      const app = surface && surface.id !== HOME ? surface.title : undefined
      const named = app ?? (id === ROOT || id === undefined ? undefined : (label ?? `#${id}`))
      const name = [projectTitle(system()) ?? 'Ultimate', named].filter(Boolean).join(' · ')
      return busy ? `● ${name}` : name
    },
    (title) => {
      document.title = title
    },
  )
}

const query = new URLSearchParams(location.search)
const embedded = (window.top !== window && !query.has('shell')) || query.has('showme')

let lastReportedMissingSurface: string | undefined

export function App() {
  const readiness = useReady()
  const ready = createMemo(() => readiness().ready)
  const extensions = useExtensions()
  const [chosen] = useUiState<JsonValue>(shellKeys.surface, null)
  const preferred = useStore((state) => state.system?.project.settings.defaultSurface)
  const resolved = createMemo(() => shownSurface(extensions(), chosen(), preferred()))
  const pending = () => resolved().pending
  const streamHasSurfaceChoice = useStore(
    (state) => state.shared !== undefined && state.system !== undefined,
  )
  const shown = useStore((state) => state.ui.surface)
  const viewed = useStore((state) => state.view !== undefined)
  const stack = (<div class="contents" />) as HTMLDivElement
  useDocumentTitle()

  createEffect(
    () => ready() && !pending() && viewed(),
    (surfaceAndConversationRendered) => {
      if (surfaceAndConversationRendered) rendered()
    },
  )
  createEffect(
    () => ({ choice: streamHasSurfaceChoice(), pending: pending(), missing: resolved().missing }),
    ({ choice, pending: waiting, missing }) => {
      if (!choice || waiting || missing === lastReportedMissingSurface) return
      lastReportedMissingSurface = missing
      if (missing)
        store.notify({
          level: 'warning',
          message:
            missing === HOME
              ? 'The Agent surface is not installed, so a bare conversation shows.'
              : `The ${missing} surface is not installed, so Agent shows.`,
        })
    },
  )
  createEffect(
    () => ({ choice: streamHasSurfaceChoice(), surface: shown() }),
    ({ choice, surface }) => {
      if (choice && surface) writingAs('app', () => uiState.set(shellKeys.shownSurface, surface))
    },
  )
  createEffect(ready, (on) => (on ? installShortcuts() : undefined))
  createEffect(ready, (on) => (on ? installModifierHint() : undefined))

  const availableSurfaces = createMemo(() => surfaceItems(extensions()), {
    equals: sameSurfaces,
  })
  const line = createMemo(
    () => {
      const surface = resolved().surface
      const home = availableSurfaces().find((item) => item.id === HOME)
      return [surface, surface?.id === HOME ? undefined : home].filter(
        (item): item is SurfaceItem => item !== undefined,
      )
    },
    { equals: sameSurfaces },
  )
  const outOfFlow = (extension: string, error: unknown, trace?: string) => (
    <StackedFailure error={error} extension={extension} stack={stack} trace={trace} />
  )
  return (
    <>
      <div class="safe-area flex">
        <Show when={ready() && !embedded}>
          <Slot fallback={outOfFlow} name="shell.rail" />
        </Show>
        <div class="flex min-w-0 flex-1 flex-col">
          <Show when={ready() && !embedded}>
            <TitleBar />
          </Show>
          <Show when={ready() && !pending()}>
            <Surfaces available={availableSurfaces()} surfaces={line()} />
          </Show>
        </div>
      </div>
      <CommandPalette />
      <ExtensionErrors stack={stack} />
      <Slot fallback={outOfFlow} name="overlay" />
    </>
  )
}
