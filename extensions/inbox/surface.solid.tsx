import { Inbox as InboxGlyph } from '@lucide/solid'
import { createEffect, createMemo, For, Show } from 'solid-js'
import {
  Header,
  Sidebar,
  cn,
  useNow,
  useSurface,
  useUiState,
  useViewport,
  writingAs,
} from '@/sdk/solid'
import { Badge, LinkOverlay, SidebarRow, Zero, showOnAppIcon } from './chrome.solid.tsx'
import {
  DISMISSED,
  FILTER,
  OLDER,
  SURFACE,
  UNLOADED,
  answeredToday,
  asFilter,
  dismissedItems,
  filtered,
  olderItems,
  toRow,
} from './items.web.ts'
import type { Filter } from './items.web.ts'
import { AddTodo, Filters } from './filters.solid.tsx'
import { List } from './list.solid.tsx'
import { Reading } from './reading.solid.tsx'
import { useSelection } from './selection.solid.tsx'
import { Waiting } from './ui.solid.tsx'

export function InboxSurface() {
  const { all, entries: waiting, messages, items, provided, places, failures } = Waiting()
  const [stored] = useUiState<Filter>(FILTER, 'all')
  const filter = () => asFilter(stored())
  const entries = createMemo(() => filtered(all(), filter()))
  const viewport = useViewport()
  const phone = () => viewport() !== 'desktop'
  const now = useNow(60_000)
  const olderOpen = useUiState(OLDER, false)
  const dismissedOpen = useUiState(DISMISSED, false)
  const older = createMemo(() => filtered(olderItems(provided()), filter()))
  const dismissed = createMemo(() =>
    filtered(dismissedItems(messages(), items(), places(), now()), filter()),
  )
  const visible = createMemo(() => [
    ...entries(),
    ...(olderOpen[0]() ? older() : []),
    ...(dismissedOpen[0]() ? dismissed() : []),
  ])
  const { item, selected, setSelected } = useSelection(visible)
  const linkedGroup = createMemo(() => {
    const link = selected()
    if (link?.at !== UNLOADED || !link.open) return undefined
    if (!olderOpen[0]() && older().some((entry) => entry.key === link.key)) return olderOpen
    if (!dismissedOpen[0]() && dismissed().some((entry) => entry.key === link.key))
      return dismissedOpen
    return undefined
  })
  createEffect(linkedGroup, (group) => {
    if (group) writingAs('app', () => group[1](true))
  })
  const rows = createMemo(() => entries().map(toRow))
  const close = () => setSelected((current) => current && { ...current, open: false })
  const head = () => (
    <div class="flex flex-col gap-2 px-3 pt-3 pb-2">
      <Filters all={all()} />
      <AddTodo />
    </div>
  )
  const groups = createMemo(() => [
    { label: 'Older', rows: older().map(toRow), bind: olderOpen },
    { label: 'Dismissed', rows: dismissed().map(toRow), bind: dismissedOpen },
  ])
  const list = () => (
    <List
      head={head()}
      phone={phone()}
      rows={rows()}
      groups={groups()}
      empty={<Zero filter={filter()} today={answeredToday(messages(), now())} />}
    />
  )
  const reading = () => !!item() && !!selected()?.open
  const openItem = createMemo(() => {
    const entry = item()
    return entry ? [entry] : []
  })
  const pane = () => (
    <For each={openItem()} keyed={(entry) => entry.key}>
      {(entry) => <Reading entry={entry()} now={now()} onBack={close} phone={phone()} />}
    </For>
  )
  return (
    <div class="flex min-h-0 flex-1">
      <Sidebar />
      <main class="flex min-w-0 flex-1 flex-col">
        <Show when={!phone() || !reading()}>
          <Header>
            <span class="flex shrink-0 items-center gap-2 text-[0.8125rem] font-medium">
              <InboxGlyph class="size-4 text-muted-foreground" />
              Inbox <Badge count={waiting().length} />
            </span>
          </Header>
        </Show>
        <div class="flex flex-col gap-1 px-3 has-[[data-extension-error]]:py-1.5">{failures}</div>
        <Show
          when={!phone()}
          fallback={
            <Show when={reading()} fallback={list()}>
              {pane()}
            </Show>
          }
        >
          <div class="flex min-h-0 flex-1">
            <div
              class={cn(
                'flex min-h-0 flex-col',
                item() ? 'w-[24rem] shrink-0 border-r border-border/70' : 'flex-1',
              )}
            >
              {list()}
            </div>
            {pane()}
          </div>
        </Show>
      </main>
    </div>
  )
}

export function InboxSidebar() {
  const active = useSurface()
  const { entries, failures } = Waiting()
  return (
    <>
      <SidebarRow
        active={active() === SURFACE}
        count={entries().length}
        oldest={entries().length ? Math.min(...entries().map((entry) => entry.at)) : undefined}
      />
      {failures}
    </>
  )
}

export function WaitingBadge() {
  const { entries, failures } = Waiting()
  return (
    <>
      <Badge count={entries().length} />
      {failures}
    </>
  )
}

export function AppBadge() {
  const { entries, loaded } = Waiting()
  const count = createMemo(() => (loaded() ? entries().length : undefined))
  createEffect(count, (shown) => {
    if (shown !== undefined) showOnAppIcon(shown)
  })
  return null
}

export function WaitingLink() {
  const { entries } = Waiting()
  return <LinkOverlay entries={entries()} />
}
