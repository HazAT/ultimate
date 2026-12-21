import { Check, ChevronRight, Inbox } from '@lucide/solid'
import { Show, onSettled } from 'solid-js'
import { Button } from '@/components/ui/button.solid.tsx'
import {
  api,
  cn,
  formatAgo,
  showSurface,
  switchConversation,
  useEvent,
  useNow,
  useUiState,
  writingAs,
} from '@/sdk/solid'
import { StandingAction } from '../subagents/refs.ts'
import {
  FILTER,
  SELECTED,
  SURFACE,
  UNLOADED,
  amber,
  asFilter,
  filterFor,
  keyOf,
} from './items.web.ts'
import type { Anchor, Filter, Selection } from './items.web.ts'

const emptyWords: Record<Filter, string> = {
  all: 'Nothing waits on you',
  question: 'No open questions',
  todo: 'No open to-dos',
}

async function backToUltimate(source: string) {
  const id = await api.action(StandingAction, { name: 'ultimate' })
  writingAs(source, () => {
    switchConversation(id)
    showSurface('agent')
  })
}

export function Zero(props: { filter: Filter }) {
  return (
    <div class="flex min-h-0 flex-1 overflow-y-auto" data-inbox-zero>
      <div class="m-auto flex w-full max-w-md flex-col items-center px-6 py-12 text-center">
        <span class="flex size-10 items-center justify-center rounded-full bg-muted/60">
          <Check class="size-5 text-muted-foreground" />
        </span>
        <h2 class="mt-4 text-[1.0625rem] font-semibold tracking-[-0.01em]">
          {emptyWords[props.filter]}
        </h2>
        <p class="mt-1 text-[0.875rem] text-muted-foreground">Every branch has what it needs.</p>
        <Button class="mt-6" onClick={(_, { source }) => backToUltimate(source)}>
          Back to @ultimate
        </Button>
      </div>
    </div>
  )
}

export function Badge(props: { count: number }) {
  return (
    <Show when={props.count > 0}>
      <span class={cn('font-mono text-[0.6875rem]', amber)}>{props.count}</span>
    </Show>
  )
}

export function showOnAppIcon(count: number) {
  if (!('setAppBadge' in navigator)) return
  const shown = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()
  shown.catch((error: unknown) => console.warn('App badge', error))
}

export function SidebarRow(props: { count: number; oldest?: number; active: boolean }) {
  const now = useNow(60_000, () => props.count > 0)
  return (
    <Button
      aria-current={props.active ? 'true' : undefined}
      aria-label="Show the inbox"
      class={cn(
        'mx-2 flex w-[calc(100%-1rem)] items-center gap-1.5 py-1.5 pr-2 pl-9 text-left font-normal focus-visible:ring-1 hover:bg-sidebar-accent/50',
        props.active && 'bg-sidebar-accent',
      )}
      data-inbox-sidebar
      onClick={() => showSurface(SURFACE)}
      size={null}
      variant={null}
    >
      <Inbox class={cn('size-3 shrink-0', props.count > 0 ? amber : 'text-muted-foreground')} />
      <span
        class={cn(
          'min-w-0 flex-1 truncate font-mono text-[0.6563rem]',
          props.count > 0 ? amber : 'text-foreground/70',
        )}
      >
        Inbox{props.count > 0 ? ` · ${props.count}` : ''}
      </span>
      <Show when={props.oldest !== undefined}>
        <span class="shrink-0 font-mono text-[0.625rem] text-muted-foreground">
          oldest {formatAgo(props.oldest!, now())}
        </span>
      </Show>
      <ChevronRight class="size-3 shrink-0 text-muted-foreground/60" />
    </Button>
  )
}

export function LinkOverlay(props: { entries: readonly Anchor[] }) {
  const [, setSelected] = useUiState<Selection>(SELECTED, null)
  const [, setFilter] = useUiState<Filter>(FILTER, 'all')
  const open = (key: string | undefined) => {
    if (key !== undefined) {
      const at = props.entries.find((entry) => entry.key === key)?.at ?? UNLOADED
      setFilter(filterFor(key))
      setSelected({ key, at, open: true })
    }
    showSurface(SURFACE)
  }

  useEvent('inbox:open', (value) => {
    const { key, message, filter } = value as { key?: string; message?: number; filter?: string }
    if (filter) setFilter(asFilter(filter))
    open(keyOf(key ?? message))
  })
  onSettled(() => {
    const url = new URL(location.href)
    if (!url.searchParams.has('inbox')) return
    const key = keyOf(url.searchParams.get('inbox'))
    url.searchParams.delete('inbox')
    history.replaceState(history.state, '', url)
    writingAs('app', () => open(key))
  })
  return null
}
