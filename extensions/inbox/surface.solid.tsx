import { Inbox as InboxGlyph } from '@lucide/solid'
import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { Header, Sidebar, useEvent, useNow, useSurface, useUiState, useViewport } from '@/sdk/solid'
import { Badge, LinkOverlay, SidebarRow, Zero, showOnAppIcon } from './chrome.solid.tsx'
import { FILTER, SURFACE, asFilter, filtered, toRow } from './items.web.ts'
import type { Filter, Section } from './items.web.ts'
import { AddTodo, Filters } from './filters.solid.tsx'
import { History } from './history.solid.tsx'
import { List } from './list.solid.tsx'
import { Reading } from './reading.solid.tsx'
import { useSelection } from './selection.solid.tsx'
import { Waiting } from './ui.solid.tsx'

export function InboxSurface() {
  const { all, entries: waiting, closed, failures } = Waiting()
  const [stored] = useUiState<Filter>(FILTER, 'all')
  const filter = () => asFilter(stored())
  const entries = createMemo(() => filtered(all(), filter()))
  const viewport = useViewport()
  const phone = () => viewport() !== 'desktop'
  const now = useNow(60_000)
  const { item: live, selected, setSelected } = useSelection(entries)
  const history = createMemo(() => filtered(closed(), filter()))
  const [pastKey, setPastKey] = createSignal<string>()
  const [unfolded, setUnfolded] = createSignal<readonly Section[]>([])
  const past = createMemo(() => history().find((entry) => entry.key === pastKey()))
  const item = () => past() ?? live()
  const leavePast = () => setPastKey(undefined)
  useEvent('inbox:open', leavePast)
  createEffect(
    () => pastKey() !== undefined && !past(),
    (left) => {
      if (left) leavePast()
    },
  )
  const rows = createMemo(() => entries().map(toRow))
  const close = () => {
    leavePast()
    if (selected()?.open) setSelected((current) => current && { ...current, open: false })
  }
  const head = () => (
    <div class="flex flex-col gap-2 px-3 pt-3 pb-2">
      <Filters all={all()} />
      <AddTodo />
    </div>
  )
  const reading = () => !!past() || (!!live() && !!selected()?.open)
  const openItem = createMemo(() => {
    const entry = item()
    return entry ? [entry] : []
  })
  const pane = () => (
    <For each={openItem()} keyed={(entry) => entry.key} fallback={<Zero filter={filter()} />}>
      {(entry) => <Reading entry={entry()} now={now()} onBack={close} phone={phone()} />}
    </For>
  )
  const list = () => (
    <List
      head={head()}
      onSelect={leavePast}
      past={past() && toRow(past()!)}
      phone={phone()}
      rows={rows()}
    >
      <Show when={phone() && entries().length === 0}>
        <Zero filter={filter()} />
      </Show>
      <History
        current={past()?.key}
        entries={history()}
        now={now()}
        onSelect={setPastKey}
        unfolded={[unfolded, setUnfolded]}
      />
    </List>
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
            <div class="flex w-[24rem] shrink-0 flex-col border-r border-border/70">{list()}</div>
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
        oldest={entries()[0]?.at}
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
